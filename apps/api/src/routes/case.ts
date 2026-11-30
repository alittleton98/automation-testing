import { addEvent, isDay, jurisdictionOf, markBox, textPdf, workflowOf, type Doc } from '@outcome/core';
import {
  audit,
  bodyOf,
  download,
  hasAccess,
  need,
  needPassword,
  now,
  openThread,
  ownCase,
  param,
  refuse,
  sayIn,
  str,
  threadView,
  today,
  uid,
  type App,
  type Deps,
} from '../deps';

/** A case's documents without their bytes. */
export const documentsOf = async (d: Deps, case_id: string) =>
  (await d.db.list('case_documents', { case_id })).map(({ data_base64: _bytes, ...rest }) => rest);

export async function documentFile(d: Deps, caseId: string, docId: string): Promise<Response> {
  const doc = await d.db.get('case_documents', docId);
  if (!doc || doc.case_id !== caseId) return refuse(404, 'not_found');
  return download(Uint8Array.from(Buffer.from(doc.data_base64, 'base64')), doc.content_type, doc.name);
}

export const caseView = async (d: Deps, kase: Doc) => ({
  case: kase,
  workflow: workflowOf(kase),
  documents: await documentsOf(d, kase.id),
  mail: await d.db.list('mail_pieces', { case_id: kase.id }),
});

export function caseRoutes(app: App, d: Deps) {
  const change = async (kase: Doc, fn: (c: Doc) => void) => (await d.db.update('member_cases', kase.id, fn))!;

  app.get('/member/case/:id/workflow', async (c) => c.json(await caseView(d, await ownCase(d, c))));

  app.post('/member/case/:id/account', async (c) => {
    const kase = await ownCase(d, c);
    const text = need(await bodyOf(c), 'text');
    return c.json(
      await change(kase, (x) => {
        x.what_happened = text;
        markBox(x, 'what_happened', text);
      }),
    );
  });
  app.post('/member/case/:id/journal', async (c) => {
    const kase = await ownCase(d, c);
    const text = need(await bodyOf(c), 'text');
    return c.json(await change(kase, (x) => addEvent(x, 'journal', text)));
  });
  app.post('/member/case/:id/denial', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const day = need(b, 'day');
    if (!isDay(day)) return refuse(400, 'invalid_body', { field: 'day' });
    if (day > today(c.get('user'))) return refuse(400, 'date_in_future', { field: 'day' });
    return c.json(
      await change(kase, (x) => {
        x.denial_day = day;
        addEvent(x, 'denial', `Denied on ${day}`);
      }),
    );
  });
  app.post('/member/case/:id/jurisdiction', async (c) => {
    const kase = await ownCase(d, c);
    const j = jurisdictionOf((await bodyOf(c)).jurisdiction);
    return c.json(
      await change(kase, (x) => {
        x.jurisdiction = j;
        addEvent(x, 'jurisdiction', `State set to ${j}`);
      }),
    );
  });
  app.post('/member/case/:id/box-event', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const box = need(b, 'box', 80);
    return c.json(
      await change(kase, (x) => {
        if (!markBox(x, box, str(b, 'answer') || null)) refuse(404, 'no_such_box');
      }),
    );
  });
  app.post('/member/case/:id/check-in', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const condition = need(b, 'condition', 20);
    if (!['same', 'better', 'worse', 'back'].includes(condition))
      return refuse(400, 'invalid_body', { field: 'condition' });
    return c.json(await change(kase, (x) => addEvent(x, 'check_in', condition)));
  });
  app.post('/member/case/:id/archive', async (c) => {
    const kase = await ownCase(d, c);
    const open = (await bodyOf(c)).open === true;
    return c.json(
      await change(kase, (x) => {
        x.status = open ? 'open' : 'closed';
        addEvent(x, 'status', open ? 'Reopened' : 'Closed');
      }),
    );
  });
  app.post('/member/case/:id/sign', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const name = need(b, 'name', 120);
    const document = need(b, 'document', 80);
    needPassword(d, b);
    return c.json(
      await change(kase, (x) => {
        x.signatures.push({ at: now(), name, document });
        if (!markBox(x, document, name)) addEvent(x, 'signed', document);
        if (document === 'file_claim') x.status = 'submitted';
      }),
    );
  });

  // Documents: kept as bytes, read by the simulated reader, each reading waiting for the member's yes.
  app.post('/member/case/:id/document', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const name = need(b, 'name', 200);
    const data_base64 = need(b, 'data_base64', 12_000_000);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data_base64) || data_base64.length % 4)
      return refuse(400, 'invalid_body', { field: 'data_base64' });
    const type = str(b, 'content_type', 100);
    const content_type = /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream';
    const read = await d.vendors.llm.readDocument({ name, content_type });
    const doc = {
      id: uid(),
      case_id: kase.id,
      member_id: kase.member_id,
      name,
      content_type,
      kind: read.kind,
      created_at: now(),
    };
    await d.db.put('case_documents', { ...doc, data_base64 });
    const box = str(b, 'box', 80);
    await change(kase, (x) => {
      for (const [slot, value] of Object.entries(read.slots)) {
        // What the member already confirmed is never overwritten by a reading.
        if (x.slots[slot]?.state !== 'confirmed') x.slots[slot] = { value, state: 'read', doc_id: doc.id };
      }
      addEvent(x, 'document', name);
      if (box) markBox(x, box, name);
    });
    return c.json(doc, 201);
  });
  app.get('/member/case/:id/document/:docId', async (c) =>
    documentFile(d, (await ownCase(d, c)).id, param(c, 'docId')),
  );
  app.delete('/member/case/:id/document/:docId', async (c) => {
    const kase = await ownCase(d, c);
    const doc = await d.db.get('case_documents', param(c, 'docId'));
    if (!doc || doc.case_id !== kase.id) return refuse(404, 'not_found');
    await d.db.remove('case_documents', doc.id);
    await change(kase, (x) => addEvent(x, 'document_removed', doc.name));
    return c.json({ ok: true });
  });
  for (const [verb, state] of [
    ['confirm', 'confirmed'],
    ['reject', 'rejected'],
  ] as const)
    app.post(`/member/case/:id/slot/:slotId/${verb}`, async (c) => {
      const kase = await ownCase(d, c);
      const slot = param(c, 'slotId');
      return c.json(
        await change(kase, (x) => {
          if (!Object.hasOwn(x.slots, slot)) refuse(404, 'not_found');
          x.slots[slot].state = state;
          addEvent(x, 'slot', `${slot} ${state}`);
        }),
      );
    });
  app.get('/member/case/:id/bridge-package', async (c) => {
    const kase = await ownCase(d, c);
    const lines = (kase.events as Doc[]).map((e) => `${e.at}  ${e.kind}: ${e.text}`);
    return download(textPdf(`${kase.title} (simulated package)`, lines.join('\n')), 'application/pdf', 'package.pdf');
  });

  // Lookups that go to an outside service in Keeper
  app.post('/member/case/:id/weather', async (c) =>
    c.json(await d.vendors.weather.onDay((await ownCase(d, c)).incident_day)),
  );
  app.post('/member/case/:id/providers/search', async (c) => {
    await ownCase(d, c);
    return c.json({ providers: await d.vendors.npi.search(str(await bodyOf(c), 'q', 200)) });
  });
  app.post('/member/case/:id/providers/record', async (c) => {
    const kase = await ownCase(d, c);
    const name = need(await bodyOf(c), 'name', 200);
    return c.json(
      await change(kase, (x) => {
        addEvent(x, 'provider', name);
        markBox(x, 'first_doctor', name);
      }),
    );
  });
  app.post('/member/case/:id/wage-check', async (c) => {
    const kase = await ownCase(d, c);
    const feed = (await d.db.list('member_connections', { member_id: kase.member_id })).find(
      (x) => x.data?.weekly_cents,
    );
    return c.json({
      simulated: true,
      weekly_cents: feed?.data.weekly_cents ?? null,
      coverage: await d.vendors.coverage.lookup(feed?.data.employer ?? 'unknown'),
    });
  });

  // Sharing with a steward, and the conversations that follow
  app.get('/member/case/:id/shares', async (c) => {
    const kase = await ownCase(d, c);
    return c.json({ shares: await d.db.list('case_access', { case_id: kase.id, revoked_at: null }) });
  });
  app.post('/member/case/:id/share', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const steward = need(b, 'steward_user_id', 80);
    const role = (
      await d.db.list('union_roles', { user_id: steward, local_id: c.get('user').local_id, revoked_at: null })
    )[0];
    if (!role) return refuse(404, 'no_such_steward');
    if (b.consent !== true) return refuse(400, 'consent_required');
    const id = `${kase.id}:${steward}`;
    const person = await d.identity.get('profiles', steward);
    await d.db.put('case_access', {
      id,
      case_id: kase.id,
      member_id: kase.member_id,
      grantee_id: steward,
      grantee_kind: 'steward',
      grantee_name: person?.display_name ?? 'Steward',
      scope: 'status_documents',
      accepted_at: now(),
      revoked_at: null,
    });
    await audit(d, c.get('user').id, 'shared', kase.id);
    return c.json({ ok: true }, 201);
  });
  app.delete('/member/case/:id/share/:stewardUserId', async (c) => {
    const kase = await ownCase(d, c);
    const row = await d.db.update(
      'case_access',
      `${kase.id}:${param(c, 'stewardUserId')}`,
      (x) => void (x.revoked_at ??= now()),
    );
    return row ? c.json({ ok: true }) : refuse(404, 'not_found');
  });
  app.get('/member/case/:id/access-log', async (c) =>
    c.json({ events: await d.db.list('audit_log', { case_id: (await ownCase(d, c)).id }) }),
  );

  for (const [path, kind] of [
    ['threads', 'steward'],
    ['firm-threads', 'firm'],
  ] as const) {
    const find = async (kase: Doc, id: string) => {
      const t = await d.db.get('case_threads', id);
      return t && t.case_id === kase.id && t.party_kind === kind ? t : refuse(404, 'not_found');
    };
    app.get(`/member/case/:id/${path}`, async (c) => {
      const kase = await ownCase(d, c);
      return c.json({ threads: await d.db.list('case_threads', { case_id: kase.id, party_kind: kind }) });
    });
    app.post(`/member/case/:id/${path}`, async (c) => {
      const kase = await ownCase(d, c);
      const party = need(await bodyOf(c), 'party_id', 80);
      if (!(await hasAccess(d, kase.id, party))) return refuse(403, 'not_shared');
      return c.json(await openThread(d, kase, kind, party), 201);
    });
    app.get(`/member/case/:id/${path}/:threadId`, async (c) =>
      c.json(await threadView(d, await find(await ownCase(d, c), param(c, 'threadId')))),
    );
    app.post(`/member/case/:id/${path}/:threadId/messages`, async (c) => {
      const kase = await ownCase(d, c);
      const t = await find(kase, param(c, 'threadId'));
      if (!(await hasAccess(d, kase.id, t.party_id))) return refuse(403, 'share_ended');
      return c.json(await sayIn(d, t, c.get('user'), need(await bodyOf(c), 'text')), 201);
    });
  }

  // Group texts
  app.get('/member/case/:id/text-threads', async (c) => {
    const kase = await ownCase(d, c);
    const rows = await d.db.list('text_threads', { case_id: kase.id });
    const threads = await Promise.all(
      rows.map(async (t) => ({ ...t, messages: await d.db.list('text_thread_messages', { thread_id: t.id }) })),
    );
    return c.json({ threads });
  });
  app.post('/member/case/:id/text-threads', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const phone = c.get('user').phone;
    if (!phone?.verified) return refuse(409, 'phone_not_verified');
    const person = need(b, 'to', 20);
    if (!/^\+1\d{10}$/.test(person)) return refuse(400, 'bad_number');
    const made = await d.vendors.sms.createThread({ member: phone.number, person });
    const t = { id: made.sid, case_id: kase.id, member_id: kase.member_id, to: person, state: 'active', at: now() };
    await d.db.put('text_threads', t);
    const text = str(b, 'text', 1000);
    if (text) {
      await d.vendors.sms.send({ to: person, body: text });
      await d.db.put('text_thread_messages', { id: uid(), thread_id: t.id, from: phone.number, text, at: now() });
    }
    return c.json(t, 201);
  });
  app.post('/member/case/:id/text-threads/:tid/close', async (c) => {
    const kase = await ownCase(d, c);
    const t = await d.db.get('text_threads', param(c, 'tid'));
    if (!t || t.case_id !== kase.id) return refuse(404, 'not_found');
    return c.json(await d.db.update('text_threads', t.id, (x) => void (x.state = 'closed')));
  });

  // Asking a lawyer to look, then signing their agreement
  app.get('/member/case/:id/lawyers', async (c) => {
    const kase = await ownCase(d, c);
    return c.json({
      requests: await d.db.list('review_requests', { case_id: kase.id }),
      packets: await d.db.list('engagement_packets', { case_id: kase.id }),
    });
  });
  app.post('/member/case/:id/review-requests', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const listing = await d.db.get('firm_listings', need(b, 'listing_id', 80));
    if (!listing?.published) return refuse(404, 'no_such_listing');
    if (b.consent !== true) return refuse(400, 'consent_required');
    const open = (await d.db.list('review_requests', { case_id: kase.id, firm_id: listing.firm_id })).some(
      (r) => r.status === 'sent' || r.status === 'accepted',
    );
    if (open) return refuse(409, 'already_asked');
    const r = {
      id: uid(),
      case_id: kase.id,
      member_id: kase.member_id,
      firm_id: listing.firm_id,
      firm_name: listing.name,
      case_title: kase.title,
      jurisdiction: kase.jurisdiction,
      status: 'sent',
      conflicts_clear: false,
      at: now(),
    };
    return c.json(await d.db.put('review_requests', r), 201);
  });
  app.post('/member/case/:id/review-requests/:requestId/end', async (c) => {
    const kase = await ownCase(d, c);
    const r = await d.db.get('review_requests', param(c, 'requestId'));
    if (!r || r.case_id !== kase.id) return refuse(404, 'not_found');
    const ended = await d.db.update('review_requests', r.id, (x) => {
      if (x.status !== 'sent') refuse(409, 'not_open');
      x.status = 'ended';
    });
    return c.json(ended);
  });
  app.get('/member/case/:id/engagement', async (c) =>
    c.json({ packets: await d.db.list('engagement_packets', { case_id: (await ownCase(d, c)).id }) }),
  );
  app.post('/member/case/:id/engagement/:packetId/sign', async (c) => {
    const kase = await ownCase(d, c);
    const b = await bodyOf(c);
    const p = await d.db.get('engagement_packets', param(c, 'packetId'));
    if (!p || p.case_id !== kase.id) return refuse(404, 'not_found');
    const name = need(b, 'name', 120);
    needPassword(d, b);
    const signed = await d.db.update('engagement_packets', p.id, (x) => {
      if (x.status !== 'offered') refuse(409, 'not_open');
      x.status = 'member_signed';
      x.member_signature = { name, at: now() };
    });
    return c.json(signed);
  });
}
