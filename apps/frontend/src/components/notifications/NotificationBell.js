'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getNotificationFeeds, getRealtimeSetup, markNotificationsRead, deleteNotifications } from '../../lib/api/notifications.js';
import { connectNotificationSignals, pollIntervalFor } from '../../lib/realtime/notification-signals.js';
import { createPoller } from '../../lib/ui/analytics.js';
import { FEEDS, badgeText, chunkKeys, markedAsRead, withoutKeys, mergeNotifications, unreadItems, withLastGood } from '../../lib/ui/notifications.js';
import IconButton from '../ui/IconButton.js';
import { confirmDelete } from '../../lib/ui/notice-delete.js';
import NoticeDetailModal from './NoticeDetailModal.js';
import NotificationPanel from './NotificationPanel.js';

// Notification bell (CC055): the count of unread notices and a list. Worked out by the services on each request and refreshed every
// 60 seconds while the page is visible (every 5 minutes while the push connection is up, which refreshes it at once when something changes). No emails. A notice is marked read when it is opened, or all at once.
export default function NotificationBell() {
  const [state, setState] = useState({ items: [], failed: [], partial: false, loaded: false });
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(null); // the notice whose details are open
  const box = useRef(null);
  const poller = useRef(null);
  const button = useRef(null);
  const lastGood = useRef({}); // last good answer of each feed, kept while that feed is down
  const pending = useRef(new Set()); // keys marked read here whose save Oversight has not confirmed yet
  const pendingDeleted = useRef(new Set()); // keys deleted here whose save Oversight has not confirmed yet

  useEffect(() => {
    let cancelled = false;
    let signals = null;
    let missed = false; // a push signal arrived while the page was hidden
    const options = {
      load: getNotificationFeeds,
      isVisible: () => typeof document === 'undefined' || document.visibilityState === 'visible',
      onSuccess: (feeds) => {
        const { feeds: effective, failed, good } = withLastGood(feeds, lastGood.current);
        lastGood.current = good;
        const merged = mergeNotifications(effective, { pendingReadKeys: pending.current, pendingDeletedKeys: pendingDeleted.current });
        if (feeds.oversight?.status === 'fulfilled') for (const key of feeds.oversight.value?.read_keys ?? []) pending.current.delete(key);
        if (feeds.oversight?.status === 'fulfilled') for (const key of feeds.oversight.value?.deleted_keys ?? []) pendingDeleted.current.delete(key);
        setState({ items: merged.items, failed, partial: failed.length > 0, loaded: true });
      },
      onError: () => setState((s) => ({ ...s, failed: [...FEEDS], partial: true, loaded: true })),
    };
    // The poll is the safety net: once a minute while push is not connected, every five minutes while it is (a notice that appears only because
    // time passes, like a deadline getting close, has no event to push). A push signal just makes the same fetch happen at once.
    const startPoller = (intervalMs) => {
      poller.current?.stop();
      poller.current = createPoller({ ...options, intervalMs });
      poller.current.start();
    };
    startPoller(pollIntervalFor(false));
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (missed) { missed = false; poller.current?.refresh(); } else poller.current?.resumeIfStale();
    };
    document.addEventListener('visibilitychange', onVisible);
    connectNotificationSignals({
      fetchSetup: getRealtimeSetup,
      onSignal: () => { if (document.visibilityState === 'visible') poller.current?.refresh(); else missed = true; },
      onConnectedChange: (connected) => { if (!cancelled) startPoller(pollIntervalFor(connected)); },
    }).then((connection) => { if (cancelled) connection?.close(); else signals = connection; });
    return () => {
      cancelled = true;
      signals?.close();
      document.removeEventListener('visibilitychange', onVisible);
      poller.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    const onClick = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onClick); };
  }, [open]);

  const unread = useMemo(() => unreadItems(state.items), [state.items]);
  // Delete: ask first. The notice leaves the list at once; if the server does not confirm, it comes back and the person is told.
  const remove = useCallback((item) => confirmDelete({
    run: async () => {
      pendingDeleted.current.add(item.key);
      setState((s) => ({ ...s, items: withoutKeys(s.items, [item.key]) }));
      try { await deleteNotifications([item.key]); } catch (error) { pendingDeleted.current.delete(item.key); poller.current?.refresh(); throw error; }
    },
  }), []);

  const mark = useCallback(async (keys) => {
    if (keys.length === 0) return;
    keys.forEach((key) => pending.current.add(key));
    setState((s) => ({ ...s, items: markedAsRead(s.items, keys) }));
    try {
      for (const batch of chunkKeys(keys)) await markNotificationsRead(batch);
    } catch {
      keys.forEach((key) => pending.current.delete(key));
      poller.current?.refresh();
    }
  }, []);

  return (
    <div className="relative" ref={box} data-testid="notification-bell">
      <IconButton ref={button} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? 'notification-panel' : undefined}
        label={unread.length ? `Notifications, ${unread.length} unread` : 'Notifications, none unread'}
        className="relative">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6" aria-hidden="true">
          <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6M10 19a2 2 0 0 0 4 0" />
        </svg>
        {unread.length ? <span className="absolute -right-0.5 -top-0.5 min-w-[1.1rem] rounded-full bg-maroon-700 px-1 text-center text-[0.65rem] font-bold leading-[1.1rem] text-white" data-testid="bell-count">{badgeText(unread.length)}</span> : null}
      </IconButton>
      {open ? (
        <NotificationPanel items={state.items} unreadCount={unread.length} loaded={state.loaded} partial={state.partial} failed={state.failed}
          onMarkAll={() => mark(unread.map((i) => i.key))} onOpenItem={(item) => { mark([item.key]); setDetail(item); setOpen(false); }} onNavigate={() => setOpen(false)} />
      ) : null}
      <NoticeDetailModal item={detail} onClose={() => setDetail(null)} onDelete={(item) => { setDetail(null); remove(item); }} />
    </div>
  );
}
