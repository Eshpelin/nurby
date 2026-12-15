"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/lib/auth";
import { useWebSocket } from "@/lib/ws";
import { useWorkerHealth } from "@/lib/useWorkerHealth";
import { computeSystemStatus } from "@/lib/systemStatus";
import { SystemStatusPill } from "./dashboard/SystemStatus";
import { NotificationItem, NotificationsDropdown } from "./notifications";
import { SecureAccountModal } from "./SecureAccountModal";
import { MegaNav, MegaNavMobile } from "./MegaNav";
import { translate } from "@/lib/i18n";

function getInitials(name: string | null | undefined): string {
  if (!name) return "N";
  return name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}


export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout, authFetch, token } = useAuth();
  const t = (key: string, values?: Record<string, string | number>) => translate(user?.locale, key, values);
  const role = user?.role ?? "viewer";
  const isGuardian = role === "guardian";

  // A guardian-role user has no business on operator surfaces. Keep them on
  // their panel. The API already denies the data; this is the UX guard.
  useEffect(() => {
    if (isGuardian && !pathname.startsWith("/guardian")) {
      router.replace("/guardian");
    }
  }, [isGuardian, pathname, router]);
  const { status: wsStatus, subscribe } = useWebSocket();
  const { down: workersDown, degraded, hasRealCameras, camerasOffline, camerasEnabled } = useWorkerHealth();
  const [vlmHealth, setVlmHealth] = useState<{
    configured: boolean; reachable: boolean; name?: string | null;
    kind?: string | null; message?: string | null;
  } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [secureOpen, setSecureOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // Close the mobile menu on navigation and on Escape.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const fetchProvider = useCallback(async () => {
    try {
      // Reachability. distinguishes "configured" from "actually working".
      const h = await authFetch("/api/providers/health");
      if (h.ok) setVlmHealth(await h.json());
    } catch {
      /* silent */
    } finally {
      setLoaded(true);
    }
  }, []);

  const fetchUnreadCount = useCallback(async () => {
    try {
      const res = await authFetch("/api/notifications/count");
      if (res.ok) {
        const data = await res.json();
        setUnreadCount((prev) => (prev === data.unread ? prev : data.unread));
      }
    } catch {
      /* silent */
    }
  }, []);

  const fetchNotifications = useCallback(async () => {
    try {
      const res = await authFetch("/api/notifications?limit=20");
      if (res.ok) {
        const list: NotificationItem[] = await res.json();
        setNotifications(list);
      }
    } catch {
      /* silent */
    }
  }, []);

  const handleMarkRead = useCallback(
    async (id: string) => {
      try {
        await authFetch(`/api/notifications/${id}/read`, { method: "PATCH" });
        setNotifications((prev) =>
          prev.map((n) => (n.id === id ? { ...n, read: true } : n))
        );
        setUnreadCount((prev) => Math.max(0, prev - 1));
      } catch {
        /* silent */
      }
    },
    []
  );

  const handleMarkAllRead = useCallback(async () => {
    try {
      await authFetch("/api/notifications/read-all", { method: "POST" });
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    } catch {
      /* silent */
    }
  }, []);

  const closeDropdown = useCallback(() => setDropdownOpen(false), []);

  const toggleDropdown = useCallback(() => {
    setDropdownOpen((prev) => {
      const opening = !prev;
      if (opening) {
        fetchNotifications();
      }
      return opening;
    });
  }, [fetchNotifications]);

  useEffect(() => {
    // Guardians do not see the operator VLM-health badge.
    if (!isGuardian) fetchProvider();
    fetchUnreadCount();
    const providerInterval = setInterval(() => {
      if (!isGuardian) fetchProvider();
    }, 30000);
    const countInterval = setInterval(fetchUnreadCount, 15000);
    return () => {
      clearInterval(providerInterval);
      clearInterval(countInterval);
    };
  }, [fetchProvider, fetchUnreadCount, isGuardian]);

  useEffect(() => subscribe("notification_updated", (message) => {
    const data = message as {
      notification_ids?: string[];
      message?: string | null;
      severity?: string;
      analysis_at?: string;
    };
    if (!data.notification_ids?.length) return;
    setNotifications((previous) => previous.map((item) =>
      data.notification_ids!.includes(item.id)
        ? { ...item, message: data.message || item.message, severity: data.severity || item.severity, updated_at: data.analysis_at || item.updated_at }
        : item,
    ));
  }), [subscribe]);

  return (
    <div className="border-b border-border bg-background sticky top-0 z-50">
      <div className="px-3 sm:px-6 h-14 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 lg:gap-8 min-w-0 flex-1">
          {/* Hamburger. Ten nav links don't fit a phone; below md they
              live in a dropdown instead of a cramped scroll strip. */}
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="md:hidden p-1.5 -ml-1 rounded-md text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"
            aria-label="Menu"
            aria-expanded={menuOpen}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              {menuOpen ? (
                <>
                  <line x1="6" y1="6" x2="18" y2="18" />
                  <line x1="18" y1="6" x2="6" y2="18" />
                </>
              ) : (
                <>
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </>
              )}
            </svg>
          </button>
          <div className="flex items-center gap-2 flex-shrink-0">
            <div className="w-7 h-7 rounded-md bg-accent flex items-center justify-center">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="black"
                strokeWidth="2.5"
              >
                <circle cx="12" cy="12" r="3" />
                <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z" />
              </svg>
            </div>
            <span className="font-semibold tracking-tight">Nurby</span>
            <span className="font-mono text-xs text-muted-foreground ml-2 hidden sm:inline">
              v0.1
            </span>
          </div>

          {/* Desktop: grouped mega-menu nav (operators). A guardian-role user
              only ever has the one surface, so skip the menus for them. */}
          {isGuardian ? (
            <nav className="hidden md:flex items-center gap-1">
              <Link
                href="/guardian"
                className={`px-3 py-1.5 rounded-md text-sm transition-colors ${
                  pathname.startsWith("/guardian") ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Guardian
              </Link>
            </nav>
          ) : (
            <MegaNav />
          )}
        </div>

        <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
          {/* Provisional owner. The account has no real credentials yet,
              so the install is wide open to anyone who can reach it. Once a
              camera exists there is footage worth protecting, so it is the
              loudest thing on the bar. Before that, an empty install has
              nothing to lose and a pulsing red alarm on the very first
              screen only scares people off, so it stays quiet and outlined. */}
          {user?.is_provisional && (
            <button
              onClick={() => setSecureOpen(true)}
              className={`flex items-center gap-1.5 px-2 sm:px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                camerasEnabled > 0
                  ? "bg-red-600 hover:bg-red-500 text-white animate-pulse"
                  : "border border-border text-muted-foreground hover:text-foreground hover:bg-muted"
              }`}
              title={t("account.secure_required")}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              <span className="hidden sm:inline">{t("account.secure_account")}</span>
              <span className="sm:hidden">{t("account.secure_short")}</span>
            </button>
          )}

          {/* Live relay status. Quiet when connected; shows reconnecting /
              offline so a stale live view reads as paused, not broken. */}
          {/* One consolidated system-status pill: worst of workers /
              AI / live-relay / degraded, or a quiet "All systems live". */}
          {loaded && (
            <SystemStatusPill
              status={computeSystemStatus({
                workersDown,
                degraded,
                wsStatus,
                hasRealCameras,
                camerasOffline,
                camerasEnabled,
                aiOffline: vlmHealth ? vlmHealth.configured && !vlmHealth.reachable : false,
              })}
            />
          )}

          {/* Notifications */}
          <div className="relative">
            <button
              onClick={toggleDropdown}
              className="relative p-1.5 rounded-md text-muted-foreground hover:text-foreground transition-colors"
              aria-label="Notifications"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold leading-none">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </button>
            <NotificationsDropdown
              open={dropdownOpen}
              onClose={closeDropdown}
              notifications={notifications}
              onMarkRead={handleMarkRead}
              onMarkAllRead={handleMarkAllRead}
              token={token}
            />
          </div>

          {/* User avatar + logout */}
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center text-xs font-medium">
              {getInitials(user?.display_name)}
            </div>
            {/* A provisional owner has random credentials it never saw, so a
                plain logout would lock it out permanently (re-bootstrap is
                blocked once a user exists). Hide logout until the account is
                secured. the red Secure-account button is the way forward. */}
            {!user?.is_provisional && (
              <button
                onClick={logout}
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                Logout
              </button>
            )}
          </div>
        </div>
      </div>
      {/* Mobile nav sheet. Operators get the interactive accordion mirror of
          the desktop mega-menu; a guardian only ever needs the one surface. */}
      {menuOpen && (
        isGuardian ? (
          <nav className="md:hidden border-t border-border bg-background px-3 py-3">
            <Link
              href="/guardian"
              className={`block px-3 py-2 rounded-md text-sm ${
                pathname.startsWith("/guardian") ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Guardian
            </Link>
          </nav>
        ) : (
          <MegaNavMobile open={menuOpen} onClose={() => setMenuOpen(false)} />
        )
      )}
      {secureOpen && <SecureAccountModal onClose={() => setSecureOpen(false)} />}
    </div>
  );
}
