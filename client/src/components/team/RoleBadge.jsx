import { Crown, Shield, User } from 'lucide-react';

const ROLE_META = {
  owner: { label: 'Owner', icon: Crown, className: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/30' },
  admin: { label: 'Admin', icon: Shield, className: 'text-indigo-600 dark:text-indigo-300 bg-indigo-500/10 border-indigo-500/30' },
  member: { label: 'Member', icon: User, className: 'text-slate-600 dark:text-slate-300 bg-slate-500/10 border-slate-500/30' },
};

export default function RoleBadge({ role }) {
  const meta = ROLE_META[role] || ROLE_META.member;
  const Icon = meta.icon;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 border rounded-full text-[10px] font-bold uppercase ${meta.className}`}>
      <Icon className="w-3 h-3" /> {meta.label}
    </span>
  );
}
