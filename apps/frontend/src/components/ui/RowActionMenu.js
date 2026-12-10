'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';

const MENU_WIDTH = 192;
const ITEM_HEIGHT = 40;
const MENU_GUTTER = 8;
const ITEM_SELECTOR = '[role="menuitem"]:not([disabled])';
const ITEM_CLASS =
  'flex min-h-10 w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-slate-50 focus:bg-maroon-50 focus:text-maroon-900 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Vertical three-dot (⋮) menu for table rows, shared by every CCMS table (and the kebab
 * menu on a page header, e.g. the Registry page's "History").
 * items: [{ label, onSelect?, href?, icon?, danger?, active?, disabled? }] - an item with `href` renders as a link
 * (for example View), any other item renders as a button that calls `onSelect`. `icon` is an optional small
 * decorative glyph (an inline SVG) shown before the label. `active` marks the item as the current page
 * (for example Settings while the user is on it): it gets `aria-current="page"` and the brand tint.
 * The menu is positioned with `fixed` so the table's overflow clipping never cuts it off.
 * Callers decide which items a user may see; pass an empty list to render nothing.
 * `vertical` (default true) draws the dots top to bottom; pass `vertical={false}` for horizontal dots.
 * `trigger` replaces the dots with custom content (with `triggerClassName` for the button), and
 * `buttonRef` lets the caller keep a ref to the trigger, for example to return focus to it.
 * `disabled` disables the trigger itself (for example while a menu action it starts is still running).
 */
export default function RowActionMenu({ items, label = 'Row actions', vertical = true, trigger = null, triggerClassName = null, buttonRef: externalRef = null, disabled = false, ...triggerProps }) {
  const [pos, setPos] = useState(null); // { top, left } when open
  const ownRef = useRef(null);
  const buttonRef = externalRef ?? ownRef;
  const menuRef = useRef(null);
  const menuId = useId();
  const open = pos !== null;

  function close(returnFocus = false) {
    setPos(null);
    // preventScroll: moving focus back must not scroll the table (a scroll also dismisses the menu).
    if (returnFocus) buttonRef.current?.focus({ preventScroll: true });
  }

  function toggle() {
    if (open) return close();
    const rect = buttonRef.current.getBoundingClientRect();
    const height = items.length * ITEM_HEIGHT + 16;
    const below = Math.max(0, window.innerHeight - rect.bottom - MENU_GUTTER - 4);
    const above = Math.max(0, rect.top - MENU_GUTTER - 4);
    const openUp = below < Math.min(height, 160) && above > below;
    const maxHeight = Math.min(height, openUp ? above : below);
    const width = Math.min(MENU_WIDTH, Math.max(0, window.innerWidth - (MENU_GUTTER * 2)));
    setPos({
      top: openUp ? Math.max(MENU_GUTTER, rect.top - maxHeight - 4) : rect.bottom + 4,
      left: Math.max(MENU_GUTTER, Math.min(rect.right - width, window.innerWidth - width - MENU_GUTTER)),
      width,
      maxHeight,
    });
  }

  useEffect(() => {
    if (!open) return undefined;
    function onPointerDown(event) {
      if (menuRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return;
      setPos(null);
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        setPos(null);
        buttonRef.current?.focus({ preventScroll: true });
      }
    }
    const dismiss = () => setPos(null);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    menuRef.current?.querySelector(ITEM_SELECTOR)?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [open, buttonRef]);

  function onMenuKeyDown(event) {
    if (event.key === 'Tab') {
      // Let Tab move on from the trigger rather than from a menu that is about to disappear.
      close(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const els = [...menuRef.current.querySelectorAll(ITEM_SELECTOR)];
    if (els.length === 0) return;
    const index = els.indexOf(document.activeElement);
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = els.length - 1;
    else if (event.key === 'ArrowDown') next = (index + 1) % els.length;
    else next = (index - 1 + els.length) % els.length;
    els[next]?.focus({ preventScroll: true });
  }

  if (!items || items.length === 0) return null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={toggle}
        disabled={disabled}
        className={triggerClassName ?? 'row-icon-button'}
        {...triggerProps}
      >
        {trigger ?? (
        <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5" aria-hidden="true">
          {vertical ? (
            <>
              <circle cx="10" cy="4" r="1.6" />
              <circle cx="10" cy="10" r="1.6" />
              <circle cx="10" cy="16" r="1.6" />
            </>
          ) : (
            <>
              <circle cx="4" cy="10" r="1.6" />
              <circle cx="10" cy="10" r="1.6" />
              <circle cx="16" cy="10" r="1.6" />
            </>
          )}
        </svg>
        )}
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          style={{ position: 'fixed', top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
          className="z-[60] overflow-y-auto overscroll-contain rounded-lg border border-slate-200 bg-white py-1 text-left shadow-lg"
        >
          {items.map((item) => {
            const tone = item.danger ? 'text-red-700' : item.active ? 'text-maroon-700 font-semibold bg-maroon-50' : 'text-slate-700';
            const content = (
              <>
                {item.icon ? <span aria-hidden="true" className={`inline-flex h-4 w-4 shrink-0 items-center justify-center ${item.active ? 'text-maroon-700' : 'text-slate-500'}`}>{item.icon}</span> : null}
                <span className="min-w-0 break-words">{item.label}</span>
              </>
            );
            if (item.href) {
              return (
                <Link key={item.label} role="menuitem" aria-current={item.active ? 'page' : undefined} href={item.href} onClick={() => close()} className={`${ITEM_CLASS} ${tone}`}>
                  {content}
                </Link>
              );
            }
            return (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                aria-current={item.active ? 'page' : undefined}
                disabled={item.disabled}
                onClick={() => {
                  // Focus the trigger before this item is removed, so a dialog opened by onSelect
                  // records the trigger (not the vanishing menu item) as the element to return to.
                  close(true);
                  item.onSelect();
                }}
                className={`${ITEM_CLASS} ${tone}`}
              >
                {content}
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
