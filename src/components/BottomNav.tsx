'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export type NavItem = { href: string; label: string };

/** Role-specific bottom navigation. Each shell passes only its own items. */
export function BottomNav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  // Longest matching prefix wins, so "/" does not light up on every page.
  const active = items
    .map((i) => i.href)
    .filter((h) => path === h || path.startsWith(h.endsWith('/') ? h : `${h}/`) || (h.endsWith('/') && path === h.slice(0, -1)))
    .sort((a, b) => b.length - a.length)[0];
  return (
    <div className="bottomnav">
      <nav>
        {items.map((i) => (
          <Link key={i.href} href={i.href} aria-current={i.href === active ? 'page' : undefined}>
            <span className="ico" aria-hidden />
            {i.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
