import { getViewingCalendarAction } from '@Gezalink/api/modules/engagement/actions';

/**
 * "Add to calendar" for a confirmed viewing (S5.3): the `.ics` file, as a download. The signed-in person's session decides who is asking;
 * the service answers only for one of the viewing's two people, and only while it is confirmed (it carries the exact pin and the meeting note,
 * which nobody else may read). Anything else is the same 404 as a viewing that does not exist.
 */
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const res = await getViewingCalendarAction({ id });
  if (res.error) {
    const status = res.error.code === 'UNAUTHENTICATED' ? 401 : res.error.message === 'viewing_not_confirmed' ? 409 : 404;
    return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  }
  return new Response(res.data.ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${res.data.filename}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
