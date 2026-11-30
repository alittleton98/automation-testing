import { createHash } from 'node:crypto';
import { MAIL_PRICES_CENTS, addEvent, draftLetter, isMailChannel, markBox, textPdf, type Doc } from '@outcome/core';
import { bodyOf, download, need, now, ownCase, param, refuse, str, type App, type Deps } from '../deps';

/** A carrier's word about a piece. A delivery is final: nothing later changes it. */
export async function carrierEvent(d: Deps, provider_id: string, status: string, at: string) {
  if (!['in_transit', 'delivered', 'returned', 'failed'].includes(status))
    return refuse(400, 'invalid_body', { field: 'status' });
  const piece = (await d.db.list('mail_pieces', { provider_id }))[0];
  if (!piece) return refuse(404, 'not_found');
  let changed = false;
  const after = await d.db.update('mail_pieces', piece.id, (p) => {
    if (['delivered', 'returned', 'failed'].includes(p.status) || p.status === status) return;
    changed = true;
    p.status = status;
    p.status_at = at;
  });
  if (changed) await d.db.update('member_cases', piece.case_id, (x) => addEvent(x, 'mail', `${piece.kind}: ${status}`));
  return after!;
}

export function mailRoutes(app: App, d: Deps) {
  const hashOf = (text: string, to: string, channel: string) =>
    createHash('sha256')
      .update(JSON.stringify([text, to, channel]))
      .digest('hex');
  const draft = (kase: Doc, kind: string, user: Doc, to: string) => ({
    kind,
    text: draftLetter(kind, kase, user.display_name, to),
  });

  app.post('/member/case/:id/letters/:box', async (c) => {
    const kase = await ownCase(d, c);
    const to = str(await bodyOf(c), 'to', 300) || 'Recipient';
    return c.json(draft(kase, param(c, 'box').slice(0, 80), c.get('user'), to));
  });
  for (const kind of [
    'notice-letter',
    'preservation-letter',
    'records-request',
    'wage-request',
    'erisa-appeal',
    'external-review-request',
    'filing-sheet',
  ])
    app.post(`/member/case/:id/${kind}`, async (c) => {
      const kase = await ownCase(d, c);
      return c.json(draft(kase, kind, c.get('user'), str(await bodyOf(c), 'to', 300) || 'Recipient'));
    });

  const read = (b: Record<string, unknown>) => {
    const channel = b.channel;
    if (!isMailChannel(channel)) return refuse(400, 'invalid_body', { field: 'channel' });
    return { channel, text: need(b, 'text', 20_000), to: need(b, 'to', 500), kind: need(b, 'kind', 80) };
  };
  app.post('/member/case/:id/mail/preview', async (c) => {
    await ownCase(d, c);
    const m = read(await bodyOf(c));
    return c.json({
      price_cents: MAIL_PRICES_CENTS[m.channel],
      simulated: true,
      approval: hashOf(m.text, m.to, m.channel),
    });
  });
  // Sends exactly what was previewed (approval is its hash), and one request_id sends once however many times it arrives.
  app.post('/member/case/:id/mail', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const m = read(b);
    if (b.approval !== hashOf(m.text, m.to, m.channel)) return refuse(409, 'preview_changed');
    if (!c.get('user').address) return refuse(409, 'address_needed');
    const id = `${kase.id}:${need(b, 'request_id', 80)}`;
    const piece = {
      id,
      case_id: kase.id,
      member_id: kase.member_id,
      ...m,
      price_cents: MAIL_PRICES_CENTS[m.channel],
      status: 'assembled',
      provider_id: null,
      tracking_number: null,
      created_at: now(),
      status_at: now(),
    };
    if (!(await d.db.insert('mail_pieces', piece))) return c.json(await d.db.get('mail_pieces', id));
    try {
      const r = { to: m.to, text: m.text, reference_id: id };
      const sent =
        m.channel === 'fax'
          ? await d.vendors.fax.send(r)
          : await d.vendors.mail.send({ ...r, channel: m.channel, to: { address: m.to } });
      const after = await d.db.update(
        'mail_pieces',
        id,
        (p) => void Object.assign(p, sent, { status: 'sent', status_at: now() }),
      );
      await d.db.update('member_cases', kase.id, (x) => {
        addEvent(x, 'mail', `${m.kind}: sent by ${m.channel}`);
        markBox(x, m.kind, 'Sent');
      });
      return c.json(after, 201);
    } catch (err) {
      await d.db.update('mail_pieces', id, (p) => void Object.assign(p, { status: 'failed', status_at: now() }));
      throw err;
    }
  });
  app.get('/member/case/:id/mail/:pieceId/verify', async (c) => {
    const kase = await ownCase(d, c);
    const p = await d.db.get('mail_pieces', param(c, 'pieceId'));
    return p && p.case_id === kase.id
      ? download(
          textPdf(`Mail record (simulated): ${p.status}`, `${p.tracking_number ?? 'no tracking'}\n\n${p.text}`),
          'application/pdf',
          'mail.pdf',
        )
      : refuse(404, 'not_found');
  });
  app.post('/member/case/:id/mail/:pieceId/delivered', async (c) => {
    const kase = await ownCase(d, c);
    const p = await d.db.get('mail_pieces', param(c, 'pieceId'));
    if (!p || p.case_id !== kase.id) return refuse(404, 'not_found');
    return c.json(await d.db.update('mail_pieces', p.id, (x) => void (x.member_says_delivered = now())));
  });
  app.get('/member/mail', async (c) =>
    c.json({ pieces: (await d.db.list('mail_pieces', { member_id: c.get('user').id })).reverse() }),
  );
  app.post('/member/case/:id/email', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const to = need(b, 'to', 200);
    const sent = await d.vendors.email.send({ to, subject: need(b, 'subject', 200), text: need(b, 'text', 20_000) });
    await d.db.update('member_cases', kase.id, (x) => addEvent(x, 'email', `Emailed ${to}`));
    return c.json(sent);
  });
}
