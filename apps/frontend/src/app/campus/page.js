'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ROLES } from 'ccms-shared/roles';
import AppShell from '../../components/layout/AppShell.js';
function Redirect() {
  const router = useRouter();
  useEffect(() => { router.replace('/'); }, [router]);
  return <p role="status">Opening Dashboard…</p>;
}
export default function CampusHome() {
  return <AppShell title="Dashboard" allowedRoles={[ROLES.EXECUTIVE]}><Redirect /></AppShell>;
}
