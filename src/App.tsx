import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowRight,
  Bell,
  Check,
  CheckCheck,
  Clock,
  Hash,
  Image as ImageIcon,
  Lock,
  MessageSquare,
  Plus,
  Settings,
  ShieldCheck,
  Star,
  UserCircle2,
  X,
} from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { Avatar } from './components/Avatar';
import { BlockConfirmModal } from './components/BlockConfirmModal';
import { ChatView } from './components/ChatView';
import { CreateGroupModal } from './components/CreateGroupModal';
import { LoginScreen } from './components/LoginScreen';
import { ProfilePage } from './components/ProfilePage';
import { ReportModal } from './components/ReportModal';
import { SettingsScreen } from './components/SettingsScreen';
import { Sidebar } from './components/Sidebar';
import { TermsPrivacyScreen } from './components/TermsPrivacyScreen';
import { UsernameOnboardingScreen } from './components/UsernameOnboardingScreen';
import {
  DEFAULT_USER_STAFF_ACCESS,
  addFavoriteUser,
  blockUser,
  createGroup,
  createInitialUserProfile,
  deleteOwnAccount,
  ensurePrimaryOwnerAdminRecord,
  fetchBlocks,
  fetchDeletedUserRecord,
  fetchOwnProfile,
  fetchStaffAccess,
  fetchUnreadCountForChat,
  getDisplayName,
  joinGroup,
  leaveGroup,
  markChatDelivered,
  markChatRead,
  recordUserActivity,
  removeChatFromMyList,
  removeFavoriteUser,
  removeFriendNickname,
  removeGroupMember,
  rotateUsername,
  setCustomUsername,
  setFriendNickname,
  startDm,
  submitReport,
  subscribeToAdminJoinRequests,
  subscribeToChatUpdates,
  subscribeToChatsReadReceipts,
  subscribeToFavorites,
  subscribeToMyChats,
  subscribeToNicknames,
  unblockUser,
  updateChatPreferences,
} from './lib/api';
import { signInWithGoogle, signOutFirebase, subscribeToAuth } from './lib/firebase';
import {
  type BrowserNotifPermission,
  getBrowserNotificationPermission,
  loadNotificationSettings,
  playNotificationChime,
  requestBrowserNotificationPermission,
  saveNotificationSettings,
  showBrowserNotification,
} from './lib/notifications';
import type {
  AppNotification,
  AppScreen,
  BlockEntry,
  ChatReadReceipt,
  ChatSummary,
  DeletedUserRecord,
  DeliveryStatus,
  FavoriteEntry,
  GroupVisibility,
  NotificationSettings,
  Profile,
  StaffAccess,
  ThemePreference,
} from './types';

const THEME_STORAGE_KEY = 'buddychat_theme';
const BASE_TITLE = 'Buddy Chat — Anonymous Real-Time Chat';

function readStoredThemePreference(): ThemePreference {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') return val;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

function formatHomeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 60_000) return 'now';
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m`;
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

interface GroupMetaPatch {
  createdBy: string | null;
  visibility: GroupVisibility;
  memberCount: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastSenderId: string | null;
  lastSenderUsername: string | null;
}

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [staffAccess, setStaffAccess] = useState<StaffAccess>(DEFAULT_USER_STAFF_ACCESS);
  const [deletedUserNotice, setDeletedUserNotice] = useState<DeletedUserRecord | null>(null);
  const [needsUsernameOnboarding, setNeedsUsernameOnboarding] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(false);

  const [screen, setScreen] = useState<AppScreen>('chat');
  const [viewedProfileUserId, setViewedProfileUserId] = useState<string | null>(null);
  const [showPublicTerms, setShowPublicTerms] = useState(false);
  const [themePreference, setThemePreference] = useState<ThemePreference>(readStoredThemePreference);

  const [myChatLinks, setMyChatLinks] = useState<ChatSummary[]>([]);
  const [groupMetaMap, setGroupMetaMap] = useState<Record<string, GroupMetaPatch>>({});
  const [loadingChats, setLoadingChats] = useState(false);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<BlockEntry[]>([]);
  const [favorites, setFavorites] = useState<FavoriteEntry[]>([]);
  const [nicknames, setNicknames] = useState<Record<string, string>>({});
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [readReceiptsByChat, setReadReceiptsByChat] = useState<Record<string, ChatReadReceipt[]>>({});

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationToast, setNotificationToast] = useState<AppNotification | null>(null);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(
    loadNotificationSettings,
  );
  const [browserNotifPermission, setBrowserNotifPermission] = useState<BrowserNotifPermission>(
    getBrowserNotificationPermission,
  );
  const [tabHidden, setTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  );

  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    userId: string | null;
    label: string;
    messageId?: string | null;
  } | null>(null);
  const [blockTarget, setBlockTarget] = useState<{
    userId: string;
    username: string;
    color?: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const blockedUserIds = useMemo(
    () => new Set(blocks.map((b) => b.blockedId)),
    [blocks],
  );

  const favoriteUserIds = useMemo(
    () => new Set(favorites.map((f) => f.targetUserId)),
    [favorites],
  );

  const chats = useMemo(() => {
    const merged = myChatLinks.map((c) => {
      const meta = groupMetaMap[c.id];
      if (!meta) return c;
      const linkTime = c.lastMessageAt ? new Date(c.lastMessageAt).getTime() : 0;
      const metaTime = meta.lastMessageAt ? new Date(meta.lastMessageAt).getTime() : 0;
      const useMetaMsg =
        Boolean(meta.lastMessageAt) &&
        (metaTime >= linkTime - 5000 || !c.lastMessageAt);
      return {
        ...c,
        ...(c.type === 'group'
          ? {
              createdBy: meta.createdBy ?? c.createdBy,
              visibility: meta.visibility,
              memberCount: meta.memberCount,
            }
          : {}),
        lastMessageAt: useMetaMsg ? meta.lastMessageAt : c.lastMessageAt,
        lastMessagePreview: useMetaMsg ? meta.lastMessagePreview : c.lastMessagePreview,
        lastSenderId: useMetaMsg ? meta.lastSenderId : c.lastSenderId,
        lastSenderUsername: useMetaMsg ? meta.lastSenderUsername : c.lastSenderUsername,
      };
    });

    return merged.sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) {
        return a.pinned ? -1 : 1;
      }
      const aTime = new Date(a.lastMessageAt ?? a.createdAt).getTime();
      const bTime = new Date(b.lastMessageAt ?? b.createdAt).getTime();
      return bTime - aTime;
    });
  }, [myChatLinks, groupMetaMap]);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) ?? null,
    [chats, activeChatId],
  );

  // Refs for real-time callbacks so listeners don't churn when UI selection changes
  const activeChatIdRef = useRef<string | null>(activeChatId);
  const screenRef = useRef<AppScreen>(screen);
  const blockedIdsRef = useRef<Set<string>>(blockedUserIds);
  const notifSettingsRef = useRef<NotificationSettings>(notificationSettings);
  const chatsRef = useRef<ChatSummary[]>(chats);
  const nicknamesRef = useRef<Record<string, string>>(nicknames);

  const myChatsInitializedRef = useRef(false);
  const knownChatIdsRef = useRef<Set<string>>(new Set());
  const lastMsgTimestampByChatRef = useRef<Map<string, string>>(new Map());
  const notifiedKeysRef = useRef<Set<string>>(new Set());
  const seenJoinReqKeysRef = useRef<Set<string>>(new Set());
  const lastCountedKeyRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  useEffect(() => {
    blockedIdsRef.current = blockedUserIds;
  }, [blockedUserIds]);

  useEffect(() => {
    notifSettingsRef.current = notificationSettings;
  }, [notificationSettings]);

  useEffect(() => {
    chatsRef.current = chats;
  }, [chats]);

  useEffect(() => {
    nicknamesRef.current = nicknames;
  }, [nicknames]);

  // Track tab visibility / focus for smart browser notifications and read marking
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const syncVisibility = () => {
      setTabHidden(document.hidden);
      setBrowserNotifPermission(getBrowserNotificationPermission());
      if (!document.hidden) {
        setFocusTick((t) => t + 1);
      }
    };
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('focus', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('focus', syncVisibility);
    };
  }, []);

  // Apply device-default theme ('system') or explicit 'light'/'dark' across browsers
  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themePreference);
    } catch {
      // ignore storage errors
    }

    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      const systemDark = media ? media.matches : true;
      const useDark =
        themePreference === 'dark' || (themePreference === 'system' && systemDark);
      document.documentElement.classList.toggle('dark', useDark);
      document.documentElement.style.colorScheme = useDark ? 'dark' : 'light';
    };

    apply();
    if (!media) return;

    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', apply);
      return () => media.removeEventListener('change', apply);
    }
    media.addListener(apply);
    return () => media.removeListener(apply);
  }, [themePreference]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!notificationToast) return;
    const timer = window.setTimeout(() => setNotificationToast(null), 4800);
    return () => window.clearTimeout(timer);
  }, [notificationToast]);

  const handleUpdateNotificationSettings = useCallback((next: NotificationSettings) => {
    setNotificationSettings(next);
    saveNotificationSettings(next);
  }, []);

  const handleRequestBrowserPermission = useCallback(async () => {
    const perm = await requestBrowserNotificationPermission();
    setBrowserNotifPermission(perm);
    if (perm === 'granted') {
      setToast('Browser notifications enabled.');
    } else if (perm === 'denied') {
      setToast('Browser notifications were blocked in browser settings.');
    }
  }, []);

  const triggerNotification = useCallback(
    (input: Omit<AppNotification, 'id' | 'read'>) => {
      const isLookingAtChat =
        input.kind === 'message' &&
        input.chatId === activeChatIdRef.current &&
        screenRef.current === 'chat' &&
        !document.hidden;

      if (isLookingAtChat) return;

      const dedupeKey = `${input.kind}:${input.chatId}:${input.createdAt}:${input.title}`;
      if (notifiedKeysRef.current.has(dedupeKey)) return;
      notifiedKeysRef.current.add(dedupeKey);

      const notif: AppNotification = {
        ...input,
        id: dedupeKey,
        read: false,
      };

      setNotifications((prev) => [notif, ...prev].slice(0, 30));

      if (notifSettingsRef.current.soundEnabled) {
        playNotificationChime();
      }

      if (!document.hidden) {
        setNotificationToast(notif);
      }

      if (notifSettingsRef.current.browserNotifications) {
        showBrowserNotification(notif.title, notif.body, () => {
          setActiveChatId(notif.chatId);
          setScreen('chat');
        });
      }
    },
    [],
  );

  const handleChatViewed = useCallback(
    (chatId: string) => {
      if (!profile || !chatId) return;
      const nowIso = new Date().toISOString();
      setMyChatLinks((prev) =>
        prev.map((c) =>
          c.id === chatId ? { ...c, lastReadAt: nowIso, markedUnread: false } : c,
        ),
      );
      setUnreadCounts((prev) => {
        if (!(chatId in prev)) return prev;
        const next = { ...prev };
        delete next[chatId];
        return next;
      });
      lastCountedKeyRef.current.delete(chatId);
      setNotifications((prev) =>
        prev.map((n) => (n.chatId === chatId && !n.read ? { ...n, read: true } : n)),
      );
      void markChatRead(profile.id, chatId);
    },
    [profile],
  );

  // Mark active chat as read on chat open, tab return, or window focus
  useEffect(() => {
    if (!profile || !activeChatId || screen !== 'chat' || tabHidden) return;
    handleChatViewed(activeChatId);
  }, [profile, activeChatId, screen, tabHidden, focusTick, handleChatViewed]);

  // Auth listener
  useEffect(() => {
    const unsubscribe = subscribeToAuth(async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        setProfile(null);
        setStaffAccess(DEFAULT_USER_STAFF_ACCESS);
        setDeletedUserNotice(null);
        setNeedsUsernameOnboarding(false);
        setMyChatLinks([]);
        setGroupMetaMap({});
        setBlocks([]);
        setFavorites([]);
        setNicknames({});
        setUnreadCounts({});
        setReadReceiptsByChat({});
        setNotifications([]);
        setNotificationToast(null);
        setActiveChatId(null);
        setViewedProfileUserId(null);
        setScreen('chat');
        myChatsInitializedRef.current = false;
        knownChatIdsRef.current.clear();
        lastMsgTimestampByChatRef.current.clear();
        notifiedKeysRef.current.clear();
        seenJoinReqKeysRef.current.clear();
        lastCountedKeyRef.current.clear();
        return;
      }

      setBootstrapping(true);
      setAuthError(null);
      try {
        const userProfile = await fetchOwnProfile(user.uid);
        if (!userProfile) {
          const deletedRecord = await fetchDeletedUserRecord(user.uid);
          if (deletedRecord) {
            setProfile(null);
            setDeletedUserNotice(deletedRecord);
            setNeedsUsernameOnboarding(false);
          } else {
            setProfile(null);
            setDeletedUserNotice(null);
            setNeedsUsernameOnboarding(true);
          }
        } else {
          setDeletedUserNotice(null);
          setProfile(userProfile);
          setNeedsUsernameOnboarding(false);
          const [blockRows, access] = await Promise.all([
            fetchBlocks(user.uid),
            fetchStaffAccess(user),
          ]);
          setBlocks(blockRows);
          setStaffAccess(access);
          if (access.isPrimaryOwner) {
            void ensurePrimaryOwnerAdminRecord(user, userProfile);
          }
          void recordUserActivity(user.uid, 'chat', { newSession: true });
        }
      } catch (err) {
        let message = err instanceof Error ? err.message : 'Unable to finish anonymous sign-in.';
        try {
          const parsed = JSON.parse(message) as { error?: string };
          if (parsed?.error) message = parsed.error;
        } catch {
          // keep message
        }
        setAuthError(message);
        await signOutFirebase();
      } finally {
        setBootstrapping(false);
      }
    });

    return () => unsubscribe();
  }, []);

  // Track user screen activity cleanly
  useEffect(() => {
    if (!profile) return;
    void recordUserActivity(profile.id, screen);
  }, [profile, screen]);

  // Real-time listener on private friend nicknames
  useEffect(() => {
    if (!profile) return;
    return subscribeToNicknames(profile.id, (map) => {
      setNicknames(map);
    });
  }, [profile]);

  // Real-time listener on favorite buddies
  useEffect(() => {
    if (!profile) return;
    return subscribeToFavorites(profile.id, (list) => {
      setFavorites(list);
    });
  }, [profile]);

  // Real-time listener on user's myChats (DMs + joined groups)
  useEffect(() => {
    if (!profile) return;
    setLoadingChats(true);
    myChatsInitializedRef.current = false;
    knownChatIdsRef.current.clear();

    const unsub = subscribeToMyChats(profile.id, (incoming) => {
      setMyChatLinks(incoming);
      setLoadingChats(false);

      if (!myChatsInitializedRef.current) {
        myChatsInitializedRef.current = true;
        const initialUnreadNotifs: AppNotification[] = [];
        for (const c of incoming) {
          knownChatIdsRef.current.add(c.id);
          if (c.lastMessageAt) {
            lastMsgTimestampByChatRef.current.set(c.id, c.lastMessageAt);
          }
          if (
            c.lastMessageAt &&
            c.lastSenderId &&
            c.lastSenderId !== profile.id &&
            !blockedIdsRef.current.has(c.lastSenderId)
          ) {
            const msgMs = new Date(c.lastMessageAt).getTime();
            const readMs = c.lastReadAt ? new Date(c.lastReadAt).getTime() : 0;
            if (msgMs > readMs) {
              void markChatDelivered(profile.id, c.id);
              if (!c.muted && !c.archived) {
                const title =
                  c.type === 'dm'
                    ? getDisplayName(
                        c.partner?.id ?? c.lastSenderId,
                        c.partner?.username ?? c.lastSenderUsername ?? 'Direct chat',
                        nicknamesRef.current,
                      )
                    : c.name ?? 'Group';
                const dedupeKey = `message:${c.id}:${c.lastMessageAt}:${title}`;
                notifiedKeysRef.current.add(dedupeKey);
                initialUnreadNotifs.push({
                  id: dedupeKey,
                  chatId: c.id,
                  kind: 'message',
                  title,
                  body: c.lastMessagePreview ?? 'New message',
                  senderUsername: c.partner?.username ?? c.lastSenderUsername ?? undefined,
                  senderColor: c.partner?.color,
                  createdAt: c.lastMessageAt,
                  read: false,
                });
              }
            }
          }
        }
        if (initialUnreadNotifs.length > 0) {
          initialUnreadNotifs.sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
          );
          setNotifications((prev) => (prev.length === 0 ? initialUnreadNotifs.slice(0, 30) : prev));
        }
        return;
      }

      for (const c of incoming) {
        const isNewlyAdded = !knownChatIdsRef.current.has(c.id);
        knownChatIdsRef.current.add(c.id);

        if (isNewlyAdded && c.type === 'group' && c.visibility === 'private') {
          triggerNotification({
            chatId: c.id,
            kind: 'group_approved',
            title: c.name ?? 'Private group',
            body: 'Your request was approved — you can now chat here.',
            createdAt: c.createdAt,
          });
        }

        if (
          c.type === 'dm' &&
          c.lastMessageAt &&
          c.lastSenderId &&
          c.lastSenderId !== profile.id &&
          !blockedIdsRef.current.has(c.lastSenderId)
        ) {
          const prevTs = lastMsgTimestampByChatRef.current.get(c.id);
          if (c.lastMessageAt !== prevTs) {
            lastMsgTimestampByChatRef.current.set(c.id, c.lastMessageAt);
            const isLookingAtChat =
              c.id === activeChatIdRef.current &&
              screenRef.current === 'chat' &&
              !document.hidden;

            if (isLookingAtChat) {
              void markChatRead(profile.id, c.id);
            } else {
              void markChatDelivered(profile.id, c.id);
            }

            if (!c.muted) {
              const senderDisplay = getDisplayName(
                c.partner?.id ?? c.lastSenderId,
                c.partner?.username ?? c.lastSenderUsername ?? 'Direct chat',
                nicknamesRef.current,
              );
              triggerNotification({
                chatId: c.id,
                kind: 'message',
                title: senderDisplay,
                body: c.lastMessagePreview ?? 'Sent a message',
                senderUsername: c.partner?.username ?? c.lastSenderUsername ?? undefined,
                senderColor: c.partner?.color,
                createdAt: c.lastMessageAt,
              });
            }
          }
        }
      }
    });

    return () => unsub();
  }, [profile, triggerNotification]);

  // Real-time listener for delivery & read receipts + canonical chat metadata across active chats
  const trackedChatIdsKey = useMemo(
    () =>
      [...myChatLinks]
        .filter((c) => !c.archived)
        .sort(
          (a, b) =>
            new Date(b.lastMessageAt ?? b.createdAt).getTime() -
            new Date(a.lastMessageAt ?? a.createdAt).getTime(),
        )
        .slice(0, 30)
        .map((c) => c.id)
        .join(','),
    [myChatLinks],
  );

  useEffect(() => {
    if (!profile || !trackedChatIdsKey) return;
    const chatIds = trackedChatIdsKey.split(',').filter(Boolean);

    const unsub = subscribeToChatUpdates(chatIds, (chatId, update, isInitial) => {
      setGroupMetaMap((prev) => ({
        ...prev,
        [chatId]: update,
      }));

      const targetChat = chatsRef.current.find((c) => c.id === chatId);
      const isGroup = targetChat?.type === 'group';

      if (isInitial) {
        if (update.lastMessageAt) {
          lastMsgTimestampByChatRef.current.set(chatId, update.lastMessageAt);
        }
        if (
          isGroup &&
          update.lastMessageAt &&
          update.lastSenderId &&
          update.lastSenderId !== profile.id &&
          !blockedIdsRef.current.has(update.lastSenderId)
        ) {
          const msgMs = new Date(update.lastMessageAt).getTime();
          const readMs = targetChat?.lastReadAt ? new Date(targetChat.lastReadAt).getTime() : 0;
          if (msgMs > readMs) {
            const isLookingAtChat =
              chatId === activeChatIdRef.current &&
              screenRef.current === 'chat' &&
              !document.hidden;
            if (isLookingAtChat) {
              void markChatRead(profile.id, chatId);
            } else {
              void markChatDelivered(profile.id, chatId);
              if (!targetChat?.muted && !targetChat?.archived) {
                const groupTitle = targetChat?.name ?? 'Group';
                const senderDisplay = update.lastSenderUsername
                  ? getDisplayName(
                      update.lastSenderId,
                      update.lastSenderUsername,
                      nicknamesRef.current,
                    )
                  : null;
                const senderPrefix = senderDisplay ? `${senderDisplay}: ` : '';
                const dedupeKey = `message:${chatId}:${update.lastMessageAt}:${groupTitle}`;
                if (!notifiedKeysRef.current.has(dedupeKey)) {
                  notifiedKeysRef.current.add(dedupeKey);
                  setNotifications((prev) =>
                    [
                      {
                        id: dedupeKey,
                        chatId,
                        kind: 'message' as const,
                        title: groupTitle,
                        body: `${senderPrefix}${update.lastMessagePreview ?? 'New message'}`,
                        senderUsername: update.lastSenderUsername ?? undefined,
                        createdAt: update.lastMessageAt!,
                        read: false,
                      },
                      ...prev,
                    ].slice(0, 30),
                  );
                }
              }
            }
          }
        }
        return;
      }

      if (
        isGroup &&
        update.lastMessageAt &&
        update.lastSenderId &&
        update.lastSenderId !== profile.id &&
        !blockedIdsRef.current.has(update.lastSenderId)
      ) {
        const prevTs = lastMsgTimestampByChatRef.current.get(chatId);
        if (update.lastMessageAt !== prevTs) {
          lastMsgTimestampByChatRef.current.set(chatId, update.lastMessageAt);
          const isLookingAtChat =
            chatId === activeChatIdRef.current &&
            screenRef.current === 'chat' &&
            !document.hidden;

          if (isLookingAtChat) {
            void markChatRead(profile.id, chatId);
          } else {
            void markChatDelivered(profile.id, chatId);
          }

          if (!targetChat?.muted) {
            const groupTitle = targetChat?.name ?? 'Group';
            const senderDisplay = update.lastSenderUsername
              ? getDisplayName(update.lastSenderId, update.lastSenderUsername, nicknamesRef.current)
              : null;
            const senderPrefix = senderDisplay ? `${senderDisplay}: ` : '';
            triggerNotification({
              chatId,
              kind: 'message',
              title: groupTitle,
              body: `${senderPrefix}${update.lastMessagePreview ?? 'New message'}`,
              senderUsername: update.lastSenderUsername ?? undefined,
              createdAt: update.lastMessageAt,
            });
          }
        }
      }
    });

    return () => unsub();
  }, [profile, trackedChatIdsKey, triggerNotification]);

  // Real-time listener for pending join requests on private groups owned by current user
  const ownedPrivateGroupIdsKey = useMemo(
    () =>
      chats
        .filter(
          (c) =>
            c.type === 'group' &&
            c.visibility === 'private' &&
            c.createdBy === profile?.id,
        )
        .map((c) => c.id)
        .sort()
        .join(','),
    [chats, profile?.id],
  );

  useEffect(() => {
    if (!profile || !ownedPrivateGroupIdsKey) return;
    const groupIds = ownedPrivateGroupIdsKey.split(',').filter(Boolean);

    const unsub = subscribeToAdminJoinRequests(groupIds, (chatId, requests, isInitial) => {
      if (isInitial) {
        for (const req of requests) {
          seenJoinReqKeysRef.current.add(`${chatId}:${req.userId}:${req.createdAt}`);
        }
        return;
      }

      const groupName = chatsRef.current.find((c) => c.id === chatId)?.name ?? 'Private group';
      for (const req of requests) {
        const reqKey = `${chatId}:${req.userId}:${req.createdAt}`;
        if (!seenJoinReqKeysRef.current.has(reqKey) && !blockedIdsRef.current.has(req.userId)) {
          seenJoinReqKeysRef.current.add(reqKey);
          triggerNotification({
            chatId,
            kind: 'join_request',
            title: `Join request · ${groupName}`,
            body: `${req.username} wants to join this private group.`,
            senderUsername: req.username,
            senderColor: req.color,
            createdAt: req.createdAt,
          });
        }
      }
    });

    return () => unsub();
  }, [profile, ownedPrivateGroupIdsKey, triggerNotification]);

  useEffect(() => {
    if (!profile || !trackedChatIdsKey) {
      setReadReceiptsByChat({});
      return;
    }
    const chatIds = trackedChatIdsKey.split(',').filter(Boolean);
    return subscribeToChatsReadReceipts(chatIds, (chatId, receipts) => {
      setReadReceiptsByChat((prev) => ({
        ...prev,
        [chatId]: receipts,
      }));
    });
  }, [profile, trackedChatIdsKey]);

  const chatDeliveryStatus = useMemo(() => {
    const statusMap: Record<string, DeliveryStatus> = {};
    if (!profile) return statusMap;

    for (const chat of chats) {
      if (chat.lastSenderId !== profile.id || !chat.lastMessageAt) continue;
      const msgMs = new Date(chat.lastMessageAt).getTime();
      if (Number.isNaN(msgMs)) continue;

      const receipts = readReceiptsByChat[chat.id] ?? [];
      let seen = false;
      let delivered = false;
      for (const r of receipts) {
        if (r.userId === profile.id) continue;
        const readMs = r.lastReadAt ? new Date(r.lastReadAt).getTime() : 0;
        const delivMs = r.lastDeliveredAt ? new Date(r.lastDeliveredAt).getTime() : 0;
        if (!Number.isNaN(readMs) && readMs >= msgMs) {
          seen = true;
          break;
        }
        if (!Number.isNaN(delivMs) && delivMs >= msgMs) {
          delivered = true;
        }
      }
      statusMap[chat.id] = seen ? 'seen' : delivered ? 'delivered' : 'sent';
    }
    return statusMap;
  }, [chats, profile, readReceiptsByChat]);

  const unreadChatIds = useMemo(() => {
    const set = new Set<string>();
    if (!profile) return set;

    for (const chat of chats) {
      if (chat.markedUnread) {
        set.add(chat.id);
        continue;
      }
      if (!chat.lastMessageAt) continue;
      if (!chat.lastSenderId || chat.lastSenderId === profile.id) continue;
      if (blockedUserIds.has(chat.lastSenderId)) continue;
      if (chat.id === activeChatId && screen === 'chat' && !tabHidden) continue;

      const msgMs = new Date(chat.lastMessageAt).getTime();
      const readMs = chat.lastReadAt ? new Date(chat.lastReadAt).getTime() : 0;
      if (msgMs > readMs) {
        set.add(chat.id);
      }
    }
    return set;
  }, [chats, profile, blockedUserIds, activeChatId, screen, tabHidden]);

  // Fetch accurate unread counts for chats with unread messages
  useEffect(() => {
    if (!profile) return;
    let cancelled = false;

    setUnreadCounts((prev) => {
      let changed = false;
      const next: Record<string, number> = {};
      for (const [id, count] of Object.entries(prev)) {
        if (unreadChatIds.has(id)) {
          next[id] = count;
        } else {
          changed = true;
          lastCountedKeyRef.current.delete(id);
        }
      }
      return changed ? next : prev;
    });

    for (const chatId of unreadChatIds) {
      const chat = chats.find((c) => c.id === chatId);
      if (!chat) continue;
      const key = `${chatId}:${chat.lastMessageAt ?? ''}:${chat.lastReadAt ?? ''}`;
      if (lastCountedKeyRef.current.get(chatId) === key) continue;
      lastCountedKeyRef.current.set(chatId, key);

      void fetchUnreadCountForChat(chatId, chat.lastReadAt).then((count) => {
        if (cancelled) return;
        setUnreadCounts((prev) => ({
          ...prev,
          [chatId]: Math.max(1, count),
        }));
      });
    }

    return () => {
      cancelled = true;
    };
  }, [profile, unreadChatIds, chats]);

  // Reflect unread badge in browser tab title
  useEffect(() => {
    const unreadNotifs = notifications.filter((n) => !n.read).length;
    const count = Math.max(unreadChatIds.size, unreadNotifs);
    document.title = count > 0 ? `(${count}) Buddy Chat` : BASE_TITLE;
    return () => {
      document.title = BASE_TITLE;
    };
  }, [unreadChatIds.size, notifications]);

  const handleSignIn = async () => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (!message.includes('popup-closed-by-user')) {
        setAuthError(message);
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutFirebase();
  };

  const handleCompleteUsernameOnboarding = async (params: {
    username: string;
    bio: string;
    color: string;
  }) => {
    if (!firebaseUser) return;
    const createdProfile = await createInitialUserProfile(firebaseUser, params.username, {
      bio: params.bio,
      color: params.color,
    });
    setProfile(createdProfile);
    setNeedsUsernameOnboarding(false);
    const [blockRows, access] = await Promise.all([
      fetchBlocks(firebaseUser.uid),
      fetchStaffAccess(firebaseUser),
    ]);
    setBlocks(blockRows);
    setStaffAccess(access);
    if (access.isPrimaryOwner) {
      void ensurePrimaryOwnerAdminRecord(firebaseUser, createdProfile);
    }
    void recordUserActivity(firebaseUser.uid, 'chat', { newSession: true });
  };

  const handleCreateGroup = async (
    name: string,
    description: string,
    visibility: GroupVisibility,
  ) => {
    if (!profile) return;
    const newChatId = await createGroup(profile, name, description, visibility);
    setActiveChatId(newChatId);
    setScreen('chat');
  };

  const handleJoinGroup = async (chatId: string) => {
    if (!profile) return;
    await joinGroup(profile, chatId);
    setActiveChatId(chatId);
    setScreen('chat');
  };

  const handleLeaveGroup = async (chatId: string) => {
    if (!profile) return;
    await leaveGroup(profile.id, chatId);
    setActiveChatId((prev) => (prev === chatId ? null : prev));
  };

  const handleStartDm = async (targetUserId: string) => {
    if (!profile) return;
    const dmChatId = await startDm(profile, targetUserId);
    setActiveChatId(dmChatId);
    setScreen('chat');
  };

  const handleSetUsername = async (nextUsername: string) => {
    if (!profile) return;
    const updated = await setCustomUsername(profile, nextUsername);
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            username: updated.username,
            lastUsernameChangeAt: updated.lastUsernameChangeAt,
            usernameHistory: updated.usernameHistory,
          }
        : prev,
    );
  };

  const handleRotateUsername = async () => {
    if (!profile) return;
    const updated = await rotateUsername(profile);
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            username: updated.username,
            lastUsernameChangeAt: updated.lastUsernameChangeAt,
            usernameHistory: updated.usernameHistory,
          }
        : prev,
    );
  };

  const handleSetNickname = async (targetUserId: string, nickname: string) => {
    if (!profile) return;
    const clean = await setFriendNickname(profile.id, targetUserId, nickname);
    setNicknames((prev) => ({ ...prev, [targetUserId]: clean }));
  };

  const handleRemoveNickname = async (targetUserId: string) => {
    if (!profile) return;
    await removeFriendNickname(profile.id, targetUserId);
    setNicknames((prev) => {
      const next = { ...prev };
      delete next[targetUserId];
      return next;
    });
  };

  const handleBlockConfirm = async () => {
    if (!profile || !blockTarget) return;
    await blockUser(profile.id, blockTarget);
    const nextBlocks = await fetchBlocks(profile.id);
    setBlocks(nextBlocks);
    setToast(`Blocked ${blockTarget.username}.`);
  };

  const handleUnblock = async (blockedId: string) => {
    if (!profile) return;
    await unblockUser(profile.id, blockedId);
    const nextBlocks = await fetchBlocks(profile.id);
    setBlocks(nextBlocks);
  };

  const handleToggleFavoriteUser = async (target: {
    userId: string;
    username: string;
    color?: string;
  }) => {
    if (!profile) return;
    const displayName = getDisplayName(target.userId, target.username, nicknames);
    if (favoriteUserIds.has(target.userId)) {
      await removeFavoriteUser(profile.id, target.userId);
      setToast(`Removed ${displayName} from favorites.`);
    } else {
      await addFavoriteUser(profile.id, target);
      setToast(`Added ${displayName} to favorites.`);
    }
  };

  const handleRemoveFavorite = async (targetUserId: string) => {
    if (!profile) return;
    await removeFavoriteUser(profile.id, targetUserId);
    setToast('Removed from favorites.');
  };

  const handleUpdateChatPrefs = async (
    chatId: string,
    prefs: {
      isFavorite?: boolean;
      pinned?: boolean;
      muted?: boolean;
      archived?: boolean;
      markedUnread?: boolean;
    },
  ) => {
    if (!profile) return;
    await updateChatPreferences(profile.id, chatId, prefs);
    if (typeof prefs.pinned === 'boolean') {
      setToast(prefs.pinned ? 'Chat pinned to top.' : 'Chat unpinned.');
    } else if (typeof prefs.muted === 'boolean') {
      setToast(prefs.muted ? 'Chat alerts muted.' : 'Chat alerts unmuted.');
    } else if (typeof prefs.archived === 'boolean') {
      setToast(prefs.archived ? 'Chat archived.' : 'Chat moved back to inbox.');
      if (prefs.archived && activeChatId === chatId) {
        setActiveChatId(null);
      }
    } else if (typeof prefs.isFavorite === 'boolean') {
      setToast(prefs.isFavorite ? 'Added to favorites.' : 'Removed from favorites.');
    } else if (prefs.markedUnread === true) {
      setToast('Marked as unread.');
    }
  };

  const handleRemoveChat = async (chat: ChatSummary) => {
    if (!profile) return;
    if (chat.type === 'group') {
      await leaveGroup(profile.id, chat.id);
      setToast(`Left ${chat.name ?? 'group'}.`);
    } else {
      await removeChatFromMyList(profile.id, chat.id);
      setToast('Conversation removed from your chat list.');
    }
    setActiveChatId((prev) => (prev === chat.id ? null : prev));
  };

  const handleRemoveGroupMember = async (chatId: string, targetUserId: string) => {
    await removeGroupMember(chatId, targetUserId);
  };

  const handleDeleteAccount = async () => {
    if (!profile) return;
    await deleteOwnAccount(profile.id);
    setToast('Your account has been permanently deleted.');
  };

  const handleSubmitReport = async (reason: string) => {
    if (!profile || !reportTarget) return;
    await submitReport({
      reporterId: profile.id,
      reportedUserId: reportTarget.userId,
      chatId: activeChatId,
      messageId: reportTarget.messageId ?? null,
      reason,
    });
    setToast('Report submitted. Thank you for helping keep rooms safe.');
  };

  const handleOpenNotification = (notif: AppNotification) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n)),
    );
    setNotificationToast(null);
    setActiveChatId(notif.chatId);
    setScreen('chat');
  };

  const openProfilePage = (userId: string) => {
    setViewedProfileUserId(userId);
    setScreen('profile');
  };

  if (!authReady || (firebaseUser && bootstrapping && !profile && !needsUsernameOnboarding && !deletedUserNotice)) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-black text-slate-900 dark:text-neutral-100 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <p className="text-base font-semibold tracking-tight">Buddy Chat</p>
          <p className="text-sm text-slate-500 dark:text-neutral-400">
            {bootstrapping ? 'Preparing your anonymous session...' : 'Loading...'}
          </p>
        </div>
      </div>
    );
  }

  if (firebaseUser && deletedUserNotice && !profile) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-black text-slate-900 dark:text-neutral-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141417] border border-red-500/30 p-6 space-y-4 text-center">
          <div className="h-11 w-11 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold tracking-tight">Account Removed</h1>
            <p className="text-xs text-slate-500 dark:text-neutral-400 leading-relaxed">
              The account <span className="font-semibold text-slate-800 dark:text-neutral-200">{deletedUserNotice.username}</span> was permanently removed from Buddy Chat by an administrator.
            </p>
            {deletedUserNotice.reason && (
              <p className="text-xs text-red-600 dark:text-red-400 pt-1">
                Reason: {deletedUserNotice.reason}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full min-h-[42px] px-4 py-2 rounded-full bg-slate-900 dark:bg-white text-white dark:text-black text-xs font-semibold"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  if (firebaseUser && needsUsernameOnboarding && !profile) {
    return (
      <UsernameOnboardingScreen
        onComplete={handleCompleteUsernameOnboarding}
        onSwitchAccount={handleSignOut}
      />
    );
  }

  if (!firebaseUser || !profile) {
    if (showPublicTerms) {
      return <TermsPrivacyScreen onBack={() => setShowPublicTerms(false)} />;
    }
    return (
      <LoginScreen
        onSignIn={handleSignIn}
        onOpenTerms={() => setShowPublicTerms(true)}
        authError={authError}
        isSigningIn={isSigningIn}
      />
    );
  }

  if (screen === 'terms') {
    return <TermsPrivacyScreen onBack={() => setScreen('settings')} />;
  }

  if (screen === 'admin' && staffAccess.isStaff) {
    return (
      <AdminDashboard
        currentUser={profile}
        currentUserEmail={firebaseUser.email ?? null}
        staffAccess={staffAccess}
        onBack={() => setScreen('chat')}
        onOpenPublicProfile={openProfilePage}
        onToast={(msg) => setToast(msg)}
      />
    );
  }

  if (screen === 'settings') {
    return (
      <SettingsScreen
        profile={profile}
        blocks={blocks}
        favorites={favorites}
        nicknames={nicknames}
        themePreference={themePreference}
        notificationSettings={notificationSettings}
        browserNotifPermission={browserNotifPermission}
        onChangeTheme={setThemePreference}
        onUpdateNotificationSettings={handleUpdateNotificationSettings}
        onRequestBrowserPermission={handleRequestBrowserPermission}
        onSetUsername={handleSetUsername}
        onRotateUsername={handleRotateUsername}
        onUnblock={handleUnblock}
        onRemoveFavorite={handleRemoveFavorite}
        onStartDm={handleStartDm}
        onOpenProfileUser={openProfilePage}
        onOpenProfile={() => openProfilePage(profile.id)}
        onOpenTerms={() => setScreen('terms')}
        onSignOut={handleSignOut}
        onDeleteAccount={handleDeleteAccount}
        staffAccess={staffAccess}
        onOpenAdmin={() => setScreen('admin')}
        onBack={() => setScreen('chat')}
      />
    );
  }

  return (
    <div className="h-dvh-safe w-full bg-slate-50 dark:bg-black text-slate-900 dark:text-neutral-100 flex overflow-hidden">
      {screen === 'profile' && viewedProfileUserId ? (
        <div className="flex-1 h-full overflow-y-auto chat-scroll">
          <ProfilePage
            targetUserId={viewedProfileUserId}
            currentUser={profile}
            nicknames={nicknames}
            isBlocked={blockedUserIds.has(viewedProfileUserId)}
            isFavorite={favoriteUserIds.has(viewedProfileUserId)}
            onBack={() => setScreen('chat')}
            onOpenSettings={() => setScreen('settings')}
            onProfileUpdated={(updated) => setProfile(updated)}
            onSetUsername={handleSetUsername}
            onRotateUsername={handleRotateUsername}
            onSetNickname={handleSetNickname}
            onRemoveNickname={handleRemoveNickname}
            onToggleFavorite={handleToggleFavoriteUser}
            onStartDm={handleStartDm}
            onRequestReport={(params) => setReportTarget(params)}
            onRequestBlock={(target) => setBlockTarget(target)}
            onUnblock={handleUnblock}
          />
        </div>
      ) : (
        <>
          <div
            className={`${
              activeChat ? 'hidden lg:block' : 'block'
            } w-full lg:w-92 h-full shrink-0`}
          >
            <Sidebar
              profile={profile}
              chats={chats}
              nicknames={nicknames}
              favoriteUserIds={favoriteUserIds}
              unreadChatIds={unreadChatIds}
              unreadCounts={unreadCounts}
              chatDeliveryStatus={chatDeliveryStatus}
              notifications={notifications}
              blockedUserIds={blockedUserIds}
              activeChatId={activeChatId}
              loadingChats={loadingChats}
              onSelectChat={(id) => setActiveChatId(id || null)}
              onMarkChatRead={handleChatViewed}
              onOpenNotification={handleOpenNotification}
              onMarkAllNotificationsRead={() =>
                setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
              }
              onClearNotifications={() => setNotifications([])}
              onJoinGroup={handleJoinGroup}
              onStartDm={handleStartDm}
              onToggleFavoriteUser={handleToggleFavoriteUser}
              onUpdateChatPrefs={handleUpdateChatPrefs}
              onRemoveChat={handleRemoveChat}
              onOpenCreateGroup={() => setCreateGroupOpen(true)}
              onOpenProfile={openProfilePage}
              onOpenSettings={() => setScreen('settings')}
              isStaff={staffAccess.isStaff}
              onOpenAdmin={() => setScreen('admin')}
              onToast={(msg) => setToast(msg)}
            />
          </div>

          <main
            className={`${
              activeChat ? 'block' : 'hidden lg:block'
            } flex-1 h-full min-w-0`}
          >
            {activeChat ? (
              <ChatView
                chat={activeChat}
                allChats={chats}
                currentUser={profile}
                nicknames={nicknames}
                favoriteUserIds={favoriteUserIds}
                blockedUserIds={blockedUserIds}
                typingEnabled={notificationSettings.typingIndicators}
                onChatViewed={handleChatViewed}
                onSelectChat={(id) => setActiveChatId(id || null)}
                onBackMobile={() => setActiveChatId(null)}
                onLeaveGroup={handleLeaveGroup}
                onRemoveChat={handleRemoveChat}
                onRemoveGroupMember={handleRemoveGroupMember}
                onToggleFavoriteUser={handleToggleFavoriteUser}
                onUpdateChatPrefs={handleUpdateChatPrefs}
                onStartDm={handleStartDm}
                onOpenProfile={openProfilePage}
                onSetNickname={handleSetNickname}
                onRemoveNickname={handleRemoveNickname}
                onRequestReport={(params) => setReportTarget(params)}
                onRequestBlock={(target) => setBlockTarget(target)}
                onToast={(msg) => setToast(msg)}
              />
            ) : (
              <div className="h-full overflow-y-auto chat-scroll bg-slate-50/70 dark:bg-black">
                <div className="w-full max-w-4xl mx-auto px-6 lg:px-10 py-8 lg:py-10 space-y-6">
                  {/* Profile Welcome & Primary Actions */}
                  <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-5 pb-6 border-b border-slate-200 dark:border-white/[0.08]">
                    <div className="flex items-center gap-4 min-w-0">
                      <Avatar
                        username={profile.username}
                        color={profile.color}
                        avatarUrl={profile.avatarUrl}
                        size="lg"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-500 dark:text-neutral-400">
                          Signed in anonymously as
                        </p>
                        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight truncate">
                          {profile.username}
                        </h1>
                        <p className="text-xs text-slate-500 dark:text-neutral-400 truncate mt-0.5">
                          {profile.bio
                            ? profile.bio
                            : 'Select a conversation on the left or start a room below.'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {staffAccess.isStaff && (
                        <button
                          type="button"
                          onClick={() => setScreen('admin')}
                          className="min-h-[40px] px-3.5 py-2 rounded-full border border-[#2B84F6]/35 bg-[#2B84F6]/10 hover:bg-[#2B84F6]/15 text-[#2B84F6] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>Admin Console</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openProfilePage(profile.id)}
                        className="min-h-[40px] px-3.5 py-2 rounded-full border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#141414] hover:bg-slate-100 dark:hover:bg-white/[0.05] text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <UserCircle2 className="w-4 h-4" />
                        <span>Profile</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setScreen('settings')}
                        className="min-h-[40px] px-3.5 py-2 rounded-full border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#141414] hover:bg-slate-100 dark:hover:bg-white/[0.05] text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Settings className="w-4 h-4" />
                        <span>Settings</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateGroupOpen(true)}
                        disabled={profile.banned}
                        className="min-h-[40px] px-4 py-2 rounded-full bg-[#2B84F6] hover:bg-[#1D74E8] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Create group</span>
                      </button>
                    </div>
                  </section>

                  {/* Compact Metrics Strip */}
                  {(() => {
                    const activeChatsList = chats.filter((c) => !c.archived);
                    const totalUnread = activeChatsList.reduce(
                      (sum, c) =>
                        sum + (unreadCounts[c.id] ?? (unreadChatIds.has(c.id) ? 1 : 0)),
                      0,
                    );
                    const groupTotal = activeChatsList.filter((c) => c.type === 'group').length;

                    return (
                      <section className="rounded-2xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.08] grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-white/[0.08]">
                        <div className="px-4 py-3.5">
                          <p className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
                            Active chats
                          </p>
                          <p className="text-xl font-bold tracking-tight tabular-nums mt-0.5">
                            {activeChatsList.length}
                          </p>
                        </div>
                        <div className="px-4 py-3.5">
                          <p className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
                            Unread messages
                          </p>
                          <p
                            className={`text-xl font-bold tracking-tight tabular-nums mt-0.5 ${
                              totalUnread > 0 ? 'text-[#2B84F6]' : ''
                            }`}
                          >
                            {totalUnread}
                          </p>
                        </div>
                        <div className="px-4 py-3.5">
                          <p className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
                            Groups joined
                          </p>
                          <p className="text-xl font-bold tracking-tight tabular-nums mt-0.5">
                            {groupTotal}
                          </p>
                        </div>
                        <div className="px-4 py-3.5">
                          <p className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
                            Retention window
                          </p>
                          <p className="text-sm font-semibold text-slate-800 dark:text-neutral-200 mt-1.5">
                            24h after seen
                          </p>
                        </div>
                      </section>
                    );
                  })()}

                  {/* Main Workspace Two-Column Grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* Recent Conversations */}
                    <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold">Recent conversations</h2>
                        <span className="text-xs text-slate-500 dark:text-neutral-400 tabular-nums">
                          {chats.filter((c) => !c.archived).length} total
                        </span>
                      </div>

                      {chats.filter((c) => !c.archived).length > 0 ? (
                        <ul className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                          {chats
                            .filter((c) => !c.archived)
                            .slice(0, 6)
                            .map((c) => {
                              const hasUnread = unreadChatIds.has(c.id);
                              const unreadCount = unreadCounts[c.id] ?? (hasUnread ? 1 : 0);
                              const isDm = c.type === 'dm';
                              const isPrivate = c.visibility === 'private';
                              const title = isDm
                                ? getDisplayName(
                                    c.partner?.id,
                                    c.partner?.username ?? 'Direct chat',
                                    nicknames,
                                  )
                                : c.name ?? 'Group';
                              const sentByMe = c.lastSenderId === profile.id;
                              const delivery = chatDeliveryStatus[c.id];
                              const previewText = c.lastMessagePreview
                                ? !isDm && !sentByMe && c.lastSenderUsername
                                  ? `${getDisplayName(c.lastSenderId, c.lastSenderUsername, nicknames)}: ${c.lastMessagePreview}`
                                  : c.lastMessagePreview
                                : isDm
                                  ? 'Direct chat · 24h after seen'
                                  : isPrivate
                                    ? 'Private group · 24h after seen'
                                    : 'Public group · 24h after seen';

                              return (
                                <li key={c.id}>
                                  <button
                                    type="button"
                                    onClick={() => setActiveChatId(c.id)}
                                    className="w-full px-5 py-3.5 flex items-center gap-3.5 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors"
                                  >
                                    {isDm ? (
                                      <Avatar
                                        username={c.partner?.username ?? 'Direct'}
                                        color={c.partner?.color ?? '#2B84F6'}
                                        avatarUrl={c.partner?.avatarUrl}
                                        size="md"
                                      />
                                    ) : (
                                      <div className="h-10 w-10 rounded-full bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-neutral-200 flex items-center justify-center shrink-0 relative">
                                        <Hash className="w-4 h-4" />
                                        {isPrivate && (
                                          <span className="absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.15] flex items-center justify-center">
                                            <Lock className="w-2.5 h-2.5 text-amber-500" />
                                          </span>
                                        )}
                                      </div>
                                    )}

                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center justify-between gap-2">
                                        <p className="text-sm font-semibold truncate">{title}</p>
                                        <span className="text-[11px] text-slate-400 dark:text-neutral-500 tabular-nums shrink-0">
                                          {formatHomeTime(c.lastMessageAt)}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between gap-2 mt-0.5">
                                        <p
                                          className={`text-xs truncate flex items-center gap-1 ${
                                            hasUnread
                                              ? 'font-medium text-slate-800 dark:text-neutral-200'
                                              : 'text-slate-500 dark:text-neutral-400'
                                          }`}
                                        >
                                          {sentByMe && delivery === 'seen' && (
                                            <CheckCheck className="w-3.5 h-3.5 text-[#2B84F6] shrink-0" />
                                          )}
                                          {sentByMe && delivery === 'delivered' && (
                                            <CheckCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                          )}
                                          {sentByMe && (!delivery || delivery === 'sent') && (
                                            <Check className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                          )}
                                          <span className="truncate">{previewText}</span>
                                        </p>

                                        {hasUnread ? (
                                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#2B84F6] text-white text-[11px] font-bold leading-none flex items-center justify-center tabular-nums shrink-0">
                                            {unreadCount > 99 ? '99+' : unreadCount}
                                          </span>
                                        ) : (
                                          <ArrowRight className="w-3.5 h-3.5 text-slate-300 dark:text-neutral-600 shrink-0" />
                                        )}
                                      </div>
                                    </div>
                                  </button>
                                </li>
                              );
                            })}
                        </ul>
                      ) : (
                        <div className="px-5 py-10 text-center space-y-2">
                          <MessageSquare className="w-7 h-7 text-slate-300 dark:text-neutral-600 mx-auto" />
                          <p className="text-sm font-medium text-slate-700 dark:text-neutral-200">
                            No conversations yet
                          </p>
                          <p className="text-xs text-slate-500 dark:text-neutral-400 max-w-xs mx-auto leading-relaxed">
                            Use the New Chat button or Browse tab in the sidebar to message an anonymous user or join a room.
                          </p>
                        </div>
                      )}
                    </section>

                    {/* Right Rail: Favorite Buddies + Ephemeral Policy */}
                    <div className="lg:col-span-5 space-y-5">
                      <section className="rounded-2xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
                        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Star className="w-4 h-4 text-amber-500 fill-current" />
                            <h2 className="text-sm font-semibold">Favorite buddies</h2>
                          </div>
                          <span className="text-xs text-slate-500 dark:text-neutral-400 tabular-nums">
                            {favorites.length}
                          </span>
                        </div>

                        {favorites.length > 0 ? (
                          <ul className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                            {favorites.slice(0, 4).map((fav) => {
                              const label = getDisplayName(fav.targetUserId, fav.username, nicknames);
                              return (
                                <li
                                  key={fav.targetUserId}
                                  className="px-5 py-3 flex items-center justify-between gap-3"
                                >
                                  <button
                                    type="button"
                                    onClick={() => openProfilePage(fav.targetUserId)}
                                    className="flex items-center gap-3 min-w-0 text-left hover:opacity-85 transition-opacity"
                                  >
                                    <Avatar username={fav.username} color={fav.color} size="sm" />
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold truncate">{label}</p>
                                      {label !== fav.username && (
                                        <p className="text-[11px] text-slate-400 dark:text-neutral-500 truncate">
                                          @{fav.username}
                                        </p>
                                      )}
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={profile.banned}
                                    onClick={() => void handleStartDm(fav.targetUserId)}
                                    className="min-h-[32px] px-3 py-1 rounded-full bg-slate-100 dark:bg-white/[0.08] hover:bg-[#2B84F6] hover:text-white disabled:opacity-50 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                                  >
                                    Message
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        ) : (
                          <div className="px-5 py-5">
                            <p className="text-xs text-slate-500 dark:text-neutral-400 leading-relaxed">
                              Star people you talk to often from any chat header or profile to open a direct chat in one click.
                            </p>
                          </div>
                        )}
                      </section>

                      <section className="rounded-2xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.08] divide-y divide-slate-100 dark:divide-white/[0.06]">
                        <div className="px-5 py-3.5 flex items-start gap-3">
                          <Clock className="w-4 h-4 text-[#2B84F6] shrink-0 mt-0.5" />
                          <div>
                            <h3 className="text-xs font-semibold">Kept until seen, 24h after</h3>
                            <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5 leading-relaxed">
                              Unseen messages stay safe until read, then auto-delete 24 hours after being seen.
                            </p>
                          </div>
                        </div>
                        <div className="px-5 py-3.5 flex items-start gap-3">
                          <Lock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                          <div>
                            <h3 className="text-xs font-semibold">Public & private rooms</h3>
                            <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5 leading-relaxed">
                              Join open rooms or create private rooms with owner join approvals.
                            </p>
                          </div>
                        </div>
                        <div className="px-5 py-3.5 flex items-start gap-3">
                          <ImageIcon className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                          <div>
                            <h3 className="text-xs font-semibold">View-once & 10 MB drag-and-drop</h3>
                            <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5 leading-relaxed">
                              Drop photos, view-once images, or files up to 10 MB straight into any chat.
                            </p>
                          </div>
                        </div>
                      </section>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </main>
        </>
      )}

      <CreateGroupModal
        isOpen={createGroupOpen}
        onClose={() => setCreateGroupOpen(false)}
        onCreate={handleCreateGroup}
      />

      <ReportModal
        isOpen={reportTarget !== null}
        targetLabel={reportTarget?.label ?? ''}
        onClose={() => setReportTarget(null)}
        onSubmit={handleSubmitReport}
      />

      <BlockConfirmModal
        isOpen={blockTarget !== null}
        username={blockTarget?.username ?? ''}
        onClose={() => setBlockTarget(null)}
        onConfirm={handleBlockConfirm}
      />

      {notificationToast && (
        <div
          role="status"
          className="fixed top-4 right-4 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-white dark:bg-[#1C1C1E] text-slate-900 dark:text-neutral-100 border border-slate-200 dark:border-white/[0.12] shadow-xl p-3 flex items-start gap-3 message-enter"
        >
          <div className="h-9 w-9 rounded-full bg-[#2B84F6]/15 text-[#2B84F6] flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" />
          </div>
          <button
            type="button"
            onClick={() => handleOpenNotification(notificationToast)}
            className="min-w-0 flex-1 text-left"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold truncate">{notificationToast.title}</p>
              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-slate-500 dark:text-neutral-400 shrink-0">
                <CheckCheck className="w-3.5 h-3.5 text-[#2B84F6]" aria-hidden="true" />
                <span>Delivered</span>
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-neutral-400 line-clamp-2 break-words [overflow-wrap:anywhere] mt-0.5">
              {notificationToast.body}
            </p>
          </button>
          <button
            type="button"
            onClick={() => setNotificationToast(null)}
            aria-label="Dismiss notification"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 px-4 py-3 rounded-xl bg-neutral-900 dark:bg-[#1C1C1E] text-white border border-white/[0.1] text-sm shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
