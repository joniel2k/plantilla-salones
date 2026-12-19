import Link from 'next/link';
import { requireRole } from '@/lib/server/context';
import { all } from '@/lib/server/db';
import { getStaff } from '@/lib/server/salon';
import { setManager } from '../../manage-actions';

export default async function StaffList({ params }: PageProps<'/s/[salon]/admin/personal'>) {
  const { salon: slug } = await params;
  const { salon, t, base, user } = await requireRole(slug, 'manager');
  const staff = await getStaff(salon.id, { all: true });
  const managers = await all<{ id: string; email: string; name: string }>(
    `select u.id, u.email, u.name from memberships m join users u on u.id = m.user_id where m.salon_id = ? and m.role = 'manager' and m.active = 1`, salon.id,
  );
  return (
    <>
      <div className="row between">
        <h1 style={{ margin: 0 }}>{t('nav.staff')}</h1>
        <Link className="btn small primary" href={`${base}/admin/personal/nuevo`}>{t('admin.newStaff')}</Link>
      </div>
      <ul className="list">
        {staff.map((s) => (
          <li key={s.id}>
            <Link href={`${base}/admin/personal/${s.id}`} className="row between" style={{ textDecoration: 'none' }}>
              <span><span className="light" style={{ background: s.color }} />{s.display_name} {s.active ? null : <span className="badge bad">—</span>}</span>
              <small>{s.commission_pct}%</small>
            </Link>
          </li>
        ))}
      </ul>
      <h2>Managers</h2>
      <ul className="list">
        {managers.map((m) => (
          <li key={m.id} className="row between">
            <span>{m.name || m.email} <small>{m.email}</small></span>
            {m.id !== user.id ? (
              <form action={setManager}>
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="email" value={m.email} />
                <input type="hidden" name="op" value="remove" />
                <button className="btn small danger">{t('common.delete')}</button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      <form action={setManager} className="row">
        <input type="hidden" name="slug" value={slug} />
        <input name="email" type="email" required placeholder={t('common.email')} className="grow" style={{ width: 'auto' }} />
        <button className="btn">{t('common.add')}</button>
      </form>
    </>
  );
}
