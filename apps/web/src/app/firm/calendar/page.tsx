'use client';

import { useRead, type Json } from '@/lib/api';
import { Loaded } from '@/components/ui';

export default function FirmCalendar() {
  return (
    <>
      <h1>Firm calendar</h1>
      <Loaded read={useRead('/firm/calendar')}>
        {({ deadlines }) =>
          deadlines.map((d: Json, i: number) => (
            <p key={i}>
              <b>{d.day}</b> {d.title}, {d.case_title} (placeholder)
            </p>
          ))
        }
      </Loaded>
    </>
  );
}
