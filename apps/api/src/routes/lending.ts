import { addEvent, type Doc } from '@outcome/core';
import {
  bodyOf,
  cents,
  need,
  needPassword,
  now,
  ownCase,
  param,
  refuse,
  uid,
  type App,
  type Ctx,
  type Deps,
} from '../deps';

const NEEDS = ['wage_gap', 'decision_window', 'stopped', 'denied'];

export function lendingRoutes(app: App, d: Deps) {
  const loanOf = async (case_id: string) => ({
    applications: await d.db.list('loan_applications', { case_id }),
    loan: (await d.db.list('loans', { case_id }))[0] ?? null,
  });

  // Member's side
  app.get('/member/case/:id/loan', async (c) => {
    const kase = await ownCase(d, c);
    const lender = (await d.db.list('lenders', { status: 'active' }))[0] ?? null;
    return c.json({ lender, ...(await loanOf(kase.id)) });
  });
  app.post('/member/case/:id/loan/apply', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const asked_cents = cents(b, 'asked_cents');
    const reason = need(b, 'need', 40);
    if (!NEEDS.includes(reason)) return refuse(400, 'invalid_body', { field: 'need' });
    if (b.consent !== true) return refuse(400, 'consent_required');
    const lender = (await d.db.list('lenders', { status: 'active' }))[0] ?? refuse(409, 'no_lender');
    if (asked_cents > lender.policy.max_cents)
      return refuse(400, 'over_policy', { max_cents: lender.policy.max_cents });
    const { applications, loan } = await loanOf(kase.id);
    if (loan || applications.some((a) => ['received', 'approved'].includes(a.status)))
      return refuse(409, 'already_open');
    const a = {
      id: uid(),
      case_id: kase.id,
      member_id: kase.member_id,
      lender_id: lender.id,
      need: reason,
      asked_cents,
      status: 'received',
      offer: null,
      at: now(),
    };
    return c.json(await d.db.put('loan_applications', a), 201);
  });
  app.post('/member/case/:id/loan/offer/accept', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const a =
      (await d.db.list('loan_applications', { case_id: kase.id, status: 'approved' }))[0] ?? refuse(409, 'no_offer');
    needPassword(d, b);
    await d.db.update('loan_applications', a.id, (x) => {
      if (x.status !== 'approved') refuse(409, 'no_offer');
      x.status = 'accepted';
    });
    const loan = {
      id: `loan_${a.id}`,
      case_id: kase.id,
      member_id: kase.member_id,
      lender_id: a.lender_id,
      ...a.offer,
      drawn_cents: 0,
      paid_cents: 0,
      paused: false,
      status: 'active',
      events: [],
      at: now(),
    };
    await d.db.insert('loans', loan);
    await d.db.update('member_cases', kase.id, (x) => addEvent(x, 'loan', 'Offer accepted (simulated)'));
    return c.json(loan, 201);
  });
  app.post('/member/case/:id/loan/draw', async (c) => {
    const kase = await ownCase(d, c);
    const amount = cents(await bodyOf(c), 'cents');
    const { loan } = await loanOf(kase.id);
    if (!loan) return refuse(404, 'not_found');
    return c.json(
      await d.db.update('loans', loan.id, (x) => {
        if (x.status !== 'active') refuse(409, 'not_active');
        if (x.paused) refuse(409, 'draws_paused');
        if (x.drawn_cents + amount > x.approved_cents) refuse(409, 'over_limit');
        x.drawn_cents += amount;
        x.events.push({ at: now(), kind: 'draw', cents: amount });
      }),
    );
  });
  app.post('/member/case/:id/loan/hardship', async (c) => {
    const kase = await ownCase(d, c);
    const text = need(await bodyOf(c), 'text');
    const { loan } = await loanOf(kase.id);
    if (!loan) return refuse(404, 'not_found');
    return c.json(
      await d.db.put('hardship_reviews', {
        id: uid(),
        loan_id: loan.id,
        lender_id: loan.lender_id,
        text,
        decision: null,
        at: now(),
      }),
      201,
    );
  });
  app.get('/member/case/:id/loan/policy', async (c) => {
    await ownCase(d, c);
    return c.json({ policy: (await d.db.list('lenders', { status: 'active' }))[0]?.policy ?? null });
  });

  // Lender's side
  const seat = async (c: Ctx) =>
    (await d.db.list('lender_users', { user_id: c.get('user').id, ended_at: null }))[0] ?? refuse(403, 'lender_only');
  app.use('/lending/*', async (c, next) => {
    await seat(c);
    const open = c.req.path === '/lending/me' || c.req.path.startsWith('/lending/mfa/');
    if (!open && !c.get('session').lender_ok) refuse(403, 'second_step_required');
    await next();
  });
  const pass = async (c: Ctx) => {
    needPassword(d, await bodyOf(c), 'code');
    await d.identity.update('sessions', c.get('session').id, (s) => void (s.lender_ok = true));
    return c.json({ ok: true });
  };
  app.post('/lending/mfa/setup', (c) => c.json({ simulated: true, hint: 'The code is the password.' }));
  app.post('/lending/mfa/confirm', pass);
  app.post('/lending/mfa/verify', pass);
  app.get('/lending/me', async (c) => {
    const s = await seat(c);
    return c.json({ seat: s, lender: await d.db.get('lenders', s.lender_id), second_step: c.get('session').lender_ok });
  });
  const mine = async (c: Ctx, table: 'loan_applications' | 'loans' | 'hardship_reviews') => {
    const x: Doc | null = await d.db.get(table, param(c, 'id'));
    return x && x.lender_id === (await seat(c)).lender_id ? x : refuse(404, 'not_found');
  };
  app.get('/lending/applications', async (c) =>
    c.json({
      applications: (await d.db.list('loan_applications', { lender_id: (await seat(c)).lender_id })).reverse(),
    }),
  );
  app.get('/lending/applications/:id', async (c) => c.json(await mine(c, 'loan_applications')));
  app.post('/lending/applications/:id/approve', async (c) => {
    const a = await mine(c, 'loan_applications');
    const lender = (await d.db.get('lenders', a.lender_id))!;
    const approved_cents = cents(await bodyOf(c), 'approved_cents');
    if (approved_cents > a.asked_cents) return refuse(400, 'over_asked');
    return c.json(
      await d.db.update('loan_applications', a.id, (x) => {
        if (x.status !== 'received') refuse(409, 'already_decided');
        x.status = 'approved';
        x.offer = { approved_cents, apr_bps: lender.policy.apr_bps };
      }),
    );
  });
  app.post('/lending/applications/:id/deny', async (c) => {
    const a = await mine(c, 'loan_applications');
    const reason = need(await bodyOf(c), 'reason', 500);
    return c.json(
      await d.db.update('loan_applications', a.id, (x) => {
        if (x.status !== 'received') refuse(409, 'already_decided');
        x.status = 'denied';
        x.reason = reason;
      }),
    );
  });
  app.get('/lending/loans', async (c) =>
    c.json({ loans: await d.db.list('loans', { lender_id: (await seat(c)).lender_id }) }),
  );
  app.get('/lending/loans/:id', async (c) => c.json(await mine(c, 'loans')));
  for (const [verb, paused] of [
    ['pause', true],
    ['resume', false],
  ] as const)
    app.post(`/lending/loans/:id/draws/${verb}`, async (c) =>
      c.json(await d.db.update('loans', (await mine(c, 'loans')).id, (x) => void (x.paused = paused))),
    );
  app.post('/lending/loans/:id/payments', async (c) => {
    const loan = await mine(c, 'loans');
    const amount = cents(await bodyOf(c), 'cents');
    return c.json(
      await d.db.update('loans', loan.id, (x) => {
        if (x.paid_cents + amount > x.drawn_cents) refuse(409, 'over_balance');
        x.paid_cents += amount;
        x.events.push({ at: now(), kind: 'payment', cents: amount });
      }),
    );
  });
  app.get('/lending/loans/:id/payoff', async (c) => {
    const x = await mine(c, 'loans');
    return c.json({ payoff_cents: x.drawn_cents - x.paid_cents, simulated: true });
  });
  app.post('/lending/loans/:id/close-paid', async (c) =>
    c.json(
      await d.db.update('loans', (await mine(c, 'loans')).id, (x) => {
        if (x.paid_cents < x.drawn_cents) refuse(409, 'balance_left');
        x.status = 'paid';
      }),
    ),
  );
  app.get('/lending/hardship', async (c) =>
    c.json({ reviews: await d.db.list('hardship_reviews', { lender_id: (await seat(c)).lender_id }) }),
  );
  app.post('/lending/hardship/:id/decide', async (c) => {
    const h = await mine(c, 'hardship_reviews');
    const decision = need(await bodyOf(c), 'decision', 500);
    return c.json(
      await d.db.update('hardship_reviews', h.id, (x) => {
        if (x.decision) refuse(409, 'already_decided');
        x.decision = decision;
      }),
    );
  });
  app.get('/lending/policy', async (c) => c.json((await d.db.get('lenders', (await seat(c)).lender_id))!.policy));
}
