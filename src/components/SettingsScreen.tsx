import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Check,
  Laptop,
  LogOut,
  MessageSquareMore,
  MessageSquarePlus,
  Moon,
  Pencil,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Star,
  Sun,
  Trash2,
  UserCircle2,
  UserX,
  Volume2,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { getDisplayName } from '../lib/api';
import { formatErrorMessage } from '../lib/firebase';
import type { BrowserNotifPermission } from '../lib/notifications';
import type {
  BlockEntry,
  FavoriteEntry,
  NotificationSettings,
  Profile,
  StaffAccess,
  ThemePreference,
} from '../types';

interface SettingsScreenProps {
  profile: Profile;
  blocks: BlockEntry[];
  favorites: FavoriteEntry[];
  nicknames: Record<string, string>;
  themePreference: ThemePreference;
  notificationSettings: NotificationSettings;
  browserNotifPermission: BrowserNotifPermission;
  onChangeTheme: (pref: ThemePreference) => void;
  onUpdateNotificationSettings: (next: NotificationSettings) => void;
  onRequestBrowserPermission: () => Promise<void>;
  onSetUsername: (nextUsername: string) => Promise<void>;
  onRotateUsername: () => Promise<void>;
  onUnblock: (blockedId: string) => Promise<void>;
  onRemoveFavorite: (targetUserId: string) => Promise<void>;
  onStartDm: (targetUserId: string) => Promise<void>;
  onOpenProfileUser: (userId: string) => void;
  onOpenProfile: () => void;
  onOpenTerms: () => void;
  onSignOut: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
  staffAccess?: StaffAccess;
  onOpenAdmin?: () => void;
  onBack: () => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  profile,
  blocks,
  favorites,
  nicknames,
  themePreference,
  notificationSettings,
  browserNotifPermission,
  onChangeTheme,
  onUpdateNotificationSettings,
  onRequestBrowserPermission,
  onSetUsername,
  onRotateUsername,
  onUnblock,
  onRemoveFavorite,
  onStartDm,
  onOpenProfileUser,
  onOpenProfile,
  onOpenTerms,
  onSignOut,
  onDeleteAccount,
  staffAccess,
  onOpenAdmin,
  onBack,
}) => {
  const [editingUsername, setEditingUsername] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState(profile.username);
  const [savingUsername, setSavingUsername] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [removingFavId, setRemovingFavId] = useState<string | null>(null);
  const [startingDmId, setStartingDmId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [requestingPerm, setRequestingPerm] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const handleSaveUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingUsername(true);
    try {
      await onSetUsername(usernameDraft);
      setEditingUsername(false);
      setFeedback({ type: 'success', text: 'Your username has been updated.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatErrorMessage(err, 'Unable to update username.'),
      });
    } finally {
      setSavingUsername(false);
    }
  };

  const handleRotate = async () => {
    setFeedback(null);
    setRotating(true);
    try {
      await onRotateUsername();
      setEditingUsername(false);
      setFeedback({ type: 'success', text: 'Your anonymous handle has been randomized.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatErrorMessage(err, 'Unable to generate a new username right now.'),
      });
    } finally {
      setRotating(false);
    }
  };

  const handleUnblock = async (blockedId: string) => {
    setUnblockingId(blockedId);
    try {
      await onUnblock(blockedId);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatErrorMessage(err, 'Could not unblock user.'),
      });
    } finally {
      setUnblockingId(null);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  const handleRemoveFav = async (targetUserId: string) => {
    setRemovingFavId(targetUserId);
    try {
      await onRemoveFavorite(targetUserId);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatErrorMessage(err, 'Could not remove favorite.'),
      });
    } finally {
      setRemovingFavId(null);
    }
  };

  const handleQuickDm = async (targetUserId: string) => {
    setStartingDmId(targetUserId);
    setFeedback(null);
    try {
      await onStartDm(targetUserId);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatErrorMessage(err, 'Could not open direct chat.'),
      });
    } finally {
      setStartingDmId(null);
    }
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE') return;
    setDeletingAccount(true);
    setDeleteError(null);
    try {
      await onDeleteAccount();
    } catch (err) {
      setDeleteError(
        formatErrorMessage(err, 'Could not delete account. Please try again after re-signing in.'),
      );
      setDeletingAccount(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-black text-slate-900 dark:text-neutral-100">
      <header className="sticky top-0 z-20 bg-slate-50/90 dark:bg-black/90 backdrop-blur-md border-b border-slate-200 dark:border-white/[0.1]">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-neutral-300 hover:text-slate-900 dark:hover:text-white min-h-[44px] px-2 -ml-2 rounded-lg transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to chats</span>
          </button>
          <span className="text-sm font-semibold tracking-tight">Settings</span>
          <div className="w-20" aria-hidden="true" />
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <section className="rounded-2xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.1] p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <Avatar
                username={profile.username}
                color={profile.color}
                avatarUrl={profile.avatarUrl}
                size="lg"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-slate-500 dark:text-neutral-400">
                  Your handle
                </p>
                <h1 className="text-xl font-bold tracking-tight truncate">{profile.username}</h1>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenProfile}
              className="min-h-[40px] px-3.5 py-1.5 rounded-full border border-slate-200 dark:border-white/[0.12] hover:bg-slate-100 dark:hover:bg-white/[0.06] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <UserCircle2 className="w-4 h-4" />
              <span>Edit profile</span>
            </button>
          </div>

          {profile.banned && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 flex items-start gap-2.5 text-sm text-red-700 dark:text-red-300">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>This account has been restricted from sending messages or joining rooms.</span>
            </div>
          )}

          {feedback && (
            <div
              role="status"
              className={`rounded-xl border px-4 py-3 text-sm break-words [overflow-wrap:anywhere] ${
                feedback.type === 'error'
                  ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="pt-4 border-t border-slate-200 dark:border-white/[0.1] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-medium">Username</p>
                <p className="text-xs text-slate-500 dark:text-neutral-400">
                  Set a custom handle or generate a random one
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!editingUsername && (
                  <button
                    type="button"
                    onClick={() => {
                      setUsernameDraft(profile.username);
                      setEditingUsername(true);
                    }}
                    disabled={profile.banned}
                    className="min-h-[40px] px-4 py-2 rounded-full bg-[#2B84F6] hover:bg-[#1D74E8] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Set username</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleRotate}
                  disabled={rotating || profile.banned}
                  className="min-h-[40px] px-4 py-2 rounded-full bg-slate-900 dark:bg-[#242426] hover:bg-slate-800 dark:hover:bg-[#2E2E32] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
                  <span>{rotating ? 'Generating...' : 'Randomize'}</span>
                </button>
              </div>
            </div>

            {editingUsername && (
              <form onSubmit={handleSaveUsername} className="space-y-2.5">
                <input
                  type="text"
                  value={usernameDraft}
                  onChange={(e) => setUsernameDraft(e.target.value)}
                  minLength={3}
                  maxLength={32}
                  placeholder="Enter username (3–32 chars, letters/numbers/_)"
                  autoFocus
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-[#1C1C1E] border border-slate-200 dark:border-white/[0.1] text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#2B84F6]"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingUsername(false)}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-medium text-slate-600 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingUsername || usernameDraft.trim().length < 3}
                    className="min-h-[38px] px-4 py-1.5 rounded-full bg-[#2B84F6] hover:bg-[#1D74E8] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{savingUsername ? 'Saving...' : 'Save'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>

        {staffAccess?.isStaff && onOpenAdmin && (
          <section className="rounded-2xl bg-white dark:bg-[#141414] border border-[#2B84F6]/30 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-xl bg-[#2B84F6]/12 text-[#2B84F6] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="space-y-0.5">
                <h2 className="text-sm font-semibold">
                  Admin & Moderation Console
                </h2>
                <p className="text-xs text-slate-500 dark:text-neutral-400">
                  {staffAccess.isPrimaryOwner
                    ? 'Signed in as Primary Platform Owner — full user, moderator, room, and tracking controls.'
                    : staffAccess.isAdmin
                      ? 'Super Admin access — manage users, moderators, reports, and tracking telemetry.'
                      : 'Moderator access — review safety reports, manage rooms, and track activity.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenAdmin}
              className="min-h-[40px] px-4 py-2 rounded-full bg-[#2B84F6] hover:bg-[#1D74E8] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Open Console</span>
            </button>
          </section>
        )}

        <section className="rounded-2xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.1] p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Notifications & Typing</h2>
            {browserNotifPermission === 'default' && (
              <button
                type="button"
                disabled={requestingPerm}
                onClick={async () => {
                  setRequestingPerm(true);
                  try {
                    await onRequestBrowserPermission();
                  } finally {
                    setRequestingPerm(false);
                  }
                }}
                className="min-h-[36px] px-3.5 py-1 rounded-full bg-[#2B84F6] hover:bg-[#1D74E8] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>{requestingPerm ? 'Requesting...' : 'Allow browser alerts'}</span>
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-200 dark:divide-white/[0.08]">
            <div className="pb-4 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <Bell className="w-4 h-4 text-[#2B84F6] shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium">Browser notifications</p>
                  <p className="text-xs text-slate-500 dark:text-neutral-400">
                    {browserNotifPermission === 'denied'
                      ? 'Blocked in browser settings. Allow notifications in site permissions to enable desktop alerts.'
                      : browserNotifPermission === 'unsupported'
                        ? 'Desktop notifications are not supported in this browser; in-app alerts remain active.'
                        : 'Alert when new messages or join requests arrive while away from a chat'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={notificationSettings.browserNotifications}
                aria-label="Toggle browser notifications"
                onClick={() => {
                  const nextVal = !notificationSettings.browserNotifications;
                  onUpdateNotificationSettings({
                    ...notificationSettings,
                    browserNotifications: nextVal,
                  });
                  if (nextVal && browserNotifPermission === 'default') {
                    void onRequestBrowserPermission();
                  }
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  notificationSettings.browserNotifications
                    ? 'bg-[#2B84F6]'
                    : 'bg-slate-300 dark:bg-white/[0.18]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                    notificationSettings.browserNotifications ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="py-4 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <Volume2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium">Notification sound</p>
                  <p className="text-xs text-slate-500 dark:text-neutral-400">
                    Play a subtle chime when incoming messages or requests arrive
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={notificationSettings.soundEnabled}
                aria-label="Toggle notification sound"
                onClick={() =>
                  onUpdateNotificationSettings({
                    ...notificationSettings,
                    soundEnabled: !notificationSettings.soundEnabled,
                  })
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  notificationSettings.soundEnabled
                    ? 'bg-[#2B84F6]'
                    : 'bg-slate-300 dark:bg-white/[0.18]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                    notificationSettings.soundEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="pt-4 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <MessageSquareMore className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium">Typing effects</p>
                  <p className="text-xs text-slate-500 dark:text-neutral-400">
                    Show live typing indicators in open conversations and broadcast when you type
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={notificationSettings.typingIndicators}
                aria-label="Toggle typing effects"
                onClick={() =>
                  onUpdateNotificationSettings({
                    ...notificationSettings,
                    typingIndicators: !notificationSettings.typingIndicators,
                  })
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  notificationSettings.typingIndicators
                    ? 'bg-[#2B84F6]'
                    : 'bg-slate-300 dark:bg-white/[0.18]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                    notificationSettings.typingIndicators ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        <section className="rounded-2xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.1] p-6 space-y-5">
          <h2 className="text-sm font-semibold">Appearance & Legal</h2>

          <div className="space-y-2.5">
            <div>
              <p className="text-sm font-medium">Theme</p>
              <p className="text-xs text-slate-500 dark:text-neutral-400">
                Follows your device theme by default (black & grey in dark mode)
              </p>
            </div>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-black">
              {([
                { key: 'system', label: 'Device', Icon: Laptop },
                { key: 'light', label: 'Light', Icon: Sun },
                { key: 'dark', label: 'Dark', Icon: Moon },
              ] as const).map(({ key, label, Icon }) => {
                const active = themePreference === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onChangeTheme(key)}
                    className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white dark:bg-[#242426] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-white/[0.1] flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">Terms and Privacy Policy</p>
              <p className="text-xs text-slate-500 dark:text-neutral-400">
                Unseen messages stay until seen; 24-hour auto-delete after seen
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenTerms}
              className="min-h-[44px] px-3 py-2 text-sm font-medium text-[#2B84F6] hover:underline whitespace-nowrap shrink-0"
            >
              Read policy
            </button>
          </div>
        </section>

        <section className="rounded-2xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.1] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-500 fill-current" />
              <h2 className="text-sm font-semibold">Favorite buddies</h2>
            </div>
            <span className="text-xs text-slate-500 dark:text-neutral-400 tabular-nums">
              {favorites.length} starred
            </span>
          </div>

          {favorites.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-neutral-400">
              No favorite buddies yet. Star a friend from their profile, chat header, or search.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-white/[0.08]">
              {favorites.map((fav) => {
                const displayName = getDisplayName(fav.targetUserId, fav.username, nicknames);
                const hasNick = Boolean(nicknames[fav.targetUserId]?.trim());
                return (
                  <li
                    key={fav.targetUserId}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenProfileUser(fav.targetUserId)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left hover:opacity-80 transition-opacity"
                    >
                      <Avatar username={fav.username} color={fav.color} size="sm" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{displayName}</p>
                        {hasNick && (
                          <p className="text-xs text-slate-500 dark:text-neutral-400 truncate">
                            @{fav.username}
                          </p>
                        )}
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleQuickDm(fav.targetUserId)}
                        disabled={startingDmId === fav.targetUserId || profile.banned}
                        className="min-h-[38px] px-3 py-1.5 rounded-full bg-[#2B84F6] hover:bg-[#1D74E8] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5" />
                        <span>{startingDmId === fav.targetUserId ? 'Opening...' : 'Chat'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveFav(fav.targetUserId)}
                        disabled={removingFavId === fav.targetUserId}
                        aria-label={`Remove ${displayName} from favorites`}
                        title="Remove from favorites"
                        className="min-h-[38px] min-w-[38px] rounded-full border border-slate-200 dark:border-white/[0.12] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400 flex items-center justify-center transition-colors"
                      >
                        <Star className="w-3.5 h-3.5 text-amber-500 fill-current" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="rounded-2xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.1] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Blocked users</h2>
            <span className="text-xs text-slate-500 dark:text-neutral-400 tabular-nums">
              {blocks.length} blocked
            </span>
          </div>

          {blocks.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-neutral-400">
              You have not blocked anyone.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-white/[0.08]">
              {blocks.map((entry) => (
                <li
                  key={entry.blockedId}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      username={entry.blockedUsername}
                      color={entry.blockedColor}
                      size="sm"
                    />
                    <span className="text-sm font-medium truncate">
                      {entry.blockedUsername}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleUnblock(entry.blockedId)}
                    disabled={unblockingId === entry.blockedId}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-full border border-slate-200 dark:border-white/[0.12] hover:bg-slate-100 dark:hover:bg-white/[0.06] text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <UserX className="w-3.5 h-3.5" />
                    <span>{unblockingId === entry.blockedId ? 'Unblocking...' : 'Unblock'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl bg-white dark:bg-[#141414] border border-red-500/25 p-6 space-y-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-red-600 dark:text-red-400">
              Account actions
            </h2>
            <p className="text-xs text-slate-500 dark:text-neutral-400 leading-relaxed">
              Sign out on this device or permanently delete your anonymous profile, chat links,
              favorites, nicknames, and login session.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="flex-1 min-h-[46px] px-5 py-2.5 rounded-full border border-slate-200 dark:border-white/[0.12] hover:bg-slate-100 dark:hover:bg-white/[0.06] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>{signingOut ? 'Signing out...' : 'Sign out'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDeleteConfirmText('');
                setDeleteError(null);
                setDeleteModalOpen(true);
              }}
              className="flex-1 min-h-[46px] px-5 py-2.5 rounded-full border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 text-red-700 dark:text-red-300 font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete account</span>
            </button>
          </div>
        </section>
      </main>

      {deleteModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!deletingAccount) setDeleteModalOpen(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-white/[0.1] shadow-2xl p-6 space-y-4 message-enter"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-full bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="delete-account-title" className="text-base font-bold tracking-tight">
                    Delete your account?
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-neutral-400">
                    This action cannot be undone.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setDeleteModalOpen(false)}
                aria-label="Close"
                className="min-h-[36px] min-w-[36px] -mr-1 -mt-1 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-neutral-300 leading-relaxed">
              Your anonymous profile (<span className="font-semibold">{profile.username}</span>),
              group memberships, saved favorites, private nicknames, block list, and authentication
              record will be permanently removed.
            </p>

            <form onSubmit={handleConfirmDeleteAccount} className="space-y-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-neutral-300">
                  Type <span className="font-mono font-bold">DELETE</span> to confirm
                </span>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  autoFocus
                  disabled={deletingAccount}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.12] text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </label>

              {deleteError && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {deleteError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingAccount}
                  onClick={() => setDeleteModalOpen(false)}
                  className="min-h-[42px] px-4 py-1.5 rounded-full border border-slate-200 dark:border-white/[0.1] hover:bg-slate-100 dark:hover:bg-white/[0.06] text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                  className="min-h-[42px] px-4 py-1.5 rounded-full bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{deletingAccount ? 'Deleting...' : 'Delete permanently'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
