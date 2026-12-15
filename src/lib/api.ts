import type { User } from 'firebase/auth';
import {
  QueryDocumentSnapshot,
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import {
  OperationType,
  deleteCurrentAuthUser,
  getFirestoreDb,
  handleFirestoreError,
} from './firebase';
import type {
  AdminChatRoomSummary,
  AdminRecord,
  AppScreen,
  AttachmentKind,
  AttachmentMeta,
  BlockEntry,
  ChatMessage,
  ChatReadReceipt,
  ChatSummary,
  DeletedUserRecord,
  FavoriteEntry,
  GroupSearchResult,
  GroupVisibility,
  JoinRequest,
  JoinRequestStatus,
  MessageReaction,
  ModerationActionType,
  ModerationLog,
  ModeratorRecord,
  Profile,
  ReplyMeta,
  ReportEntry,
  ReportStatus,
  StaffAccess,
  TypingParticipant,
  UserActivity,
  UserTrackingDetails,
  UsernameHistoryEntry,
} from '../types';

const ADJECTIVES = [
  'Silent', 'Velvet', 'Cobalt', 'Amber', 'Lunar', 'Crisp', 'Hidden', 'Swift',
  'Hollow', 'Misty', 'Clever', 'Solar', 'Silver', 'Quiet', 'Brisk', 'Feral',
  'Echo', 'Dusk', 'Frost', 'Pine', 'Cipher', 'Vesper', 'Moss', 'Ashen',
  'Vivid', 'Boreal', 'Wandering', 'Lucent', 'Glacial', 'Obsidian',
];

const NOUNS = [
  'Fox', 'Owl', 'Lynx', 'Raven', 'Otter', 'Falcon', 'Badger', 'Heron',
  'Wolf', 'Crane', 'Moth', 'Finch', 'Viper', 'Wren', 'Stag', 'Puma',
  'Seal', 'Hare', 'Kestrel', 'Sparrow', 'Comet', 'Drift', 'Harbor', 'Lantern',
  'Canyon', 'Pebble', 'Spruce', 'Beacon', 'Signal', 'Ridge',
];

const COLORS = [
  '#6366F1', '#8B5CF6', '#EC4899', '#F43F5E', '#F97316',
  '#EAB308', '#22C55E', '#10B981', '#14B8A6', '#06B6D4',
  '#0EA5E9', '#3B82F6',
];

export const PROFILE_ACCENT_COLORS = COLORS;

export const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_MESSAGES_PER_10S = 10;
const CHUNK_CHAR_SIZE = 650_000;
const MAX_ATTACHMENT_CHUNKS = 24;

function randomIndex(max: number): number {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return arr[0] % max;
}

function generateUsername(): string {
  const adj = ADJECTIVES[randomIndex(ADJECTIVES.length)];
  const noun = NOUNS[randomIndex(NOUNS.length)];
  const digits = String(randomIndex(10000)).padStart(4, '0');
  return `${adj}${noun}${digits}`;
}

export function generateSuggestedUsername(): string {
  return generateUsername();
}

function generateColor(): string {
  return COLORS[randomIndex(COLORS.length)];
}

function toIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function toNullableIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return toIso(value);
}

function parseUsernameHistory(raw: unknown): UsernameHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: UsernameHistoryEntry[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object' && 'username' in item && 'changedAt' in item) {
      entries.push({
        username: String((item as { username: unknown }).username ?? ''),
        changedAt: toIso((item as { changedAt: unknown }).changedAt),
      });
    }
  }
  return entries.slice(0, 20);
}

function mapProfileData(uid: string, data: DocumentData): Profile {
  return {
    id: String(data.uid ?? uid),
    username: String(data.username ?? 'Anonymous'),
    color: String(data.color ?? '#6366F1'),
    bio: typeof data.bio === 'string' ? data.bio : '',
    avatarUrl: typeof data.avatarUrl === 'string' && data.avatarUrl.startsWith('data:image/') ? data.avatarUrl : null,
    usernameHistory: parseUsernameHistory(data.usernameHistory),
    banned: Boolean(data.banned),
    bannedReason: typeof data.bannedReason === 'string' ? data.bannedReason : null,
    bannedAt: toNullableIso(data.bannedAt),
    lastUsernameChangeAt: toNullableIso(data.lastUsernameChangeAt),
    createdAt: toIso(data.createdAt),
  };
}

function parseAttachmentMeta(raw: unknown): AttachmentMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.id || !obj.kind || !obj.fileName || !obj.mimeType) return null;
  const kind =
    obj.kind === 'photo' || obj.kind === 'view_once_photo' || obj.kind === 'file'
      ? obj.kind
      : 'file';
  return {
    id: String(obj.id),
    kind,
    fileName: String(obj.fileName),
    mimeType: String(obj.mimeType),
    sizeBytes: typeof obj.sizeBytes === 'number' ? obj.sizeBytes : 0,
    chunkCount: typeof obj.chunkCount === 'number' ? obj.chunkCount : 1,
  };
}

function parseReplyMeta(raw: unknown): ReplyMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.messageId || !obj.senderUsername) return null;
  return {
    messageId: String(obj.messageId),
    senderUsername: String(obj.senderUsername),
    snippet: String(obj.snippet ?? '').slice(0, 160),
  };
}

function mapMessageDoc(
  chatId: string,
  docSnap: QueryDocumentSnapshot<DocumentData>,
): ChatMessage {
  const data = docSnap.data();
  return {
    id: docSnap.id,
    chatId,
    senderId: String(data.senderId ?? ''),
    senderUsername: String(data.senderUsername ?? 'Anonymous'),
    senderColor: String(data.senderColor ?? '#6366F1'),
    body: String(data.body ?? ''),
    attachment: parseAttachmentMeta(data.attachment),
    replyTo: parseReplyMeta(data.replyTo),
    forwarded: Boolean(data.forwarded),
    createdAt: toIso(data.createdAt),
    seenAt: toNullableIso(data.seenAt),
    expiresAt: toNullableIso(data.expiresAt),
    pending: docSnap.metadata.hasPendingWrites,
  };
}

export async function fetchOwnProfile(uid: string): Promise<Profile | null> {
  const db = getFirestoreDb();
  const path = `profiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'profiles', uid));
    if (!snap.exists()) return null;
    return mapProfileData(uid, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createInitialUserProfile(
  user: User,
  chosenUsernameRaw: string,
  options?: { bio?: string; color?: string },
): Promise<Profile> {
  const username = validateUsernameInput(chosenUsernameRaw);
  const bio = String(options?.bio ?? '').trim().slice(0, 240);
  const requestedColor = options?.color ?? '';
  const color = COLORS.includes(requestedColor) ? requestedColor : generateColor();

  const db = getFirestoreDb();
  const path = `profiles/${user.uid}`;
  const profileRef = doc(db, 'profiles', user.uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(profileRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (existingSnap.exists()) {
    return mapProfileData(user.uid, existingSnap.data());
  }

  // Prevent accidental duplicate usernames across active accounts
  try {
    const existingList = await getDocs(
      query(collection(db, 'profiles'), where('banned', '==', false), limit(100)),
    );
    const normalizedTarget = username.toLowerCase();
    const conflict = existingList.docs.some(
      (d) =>
        d.id !== user.uid &&
        String(d.data().username ?? '').toLowerCase() === normalizedTarget,
    );
    if (conflict) {
      throw new Error('That username is already taken. Try another one.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already taken')) {
      throw err;
    }
    // ignore transient list lookup errors and let rules enforce validity
  }

  try {
    await setDoc(profileRef, {
      uid: user.uid,
      username,
      color,
      bio,
      avatarUrl: null,
      usernameHistory: [],
      banned: false,
      lastUsernameChangeAt: null,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    id: user.uid,
    username,
    color,
    bio,
    avatarUrl: null,
    usernameHistory: [],
    banned: false,
    lastUsernameChangeAt: null,
    createdAt: new Date().toISOString(),
  };
}

export async function ensureUserProfile(user: User): Promise<Profile> {
  const existing = await fetchOwnProfile(user.uid);
  if (existing) return existing;
  return createInitialUserProfile(user, generateUsername());
}

export async function fetchProfileById(uid: string): Promise<Profile | null> {
  const db = getFirestoreDb();
  const path = `profiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'profiles', uid));
    if (!snap.exists()) return null;
    return mapProfileData(uid, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchProfilesMap(uids: string[]): Promise<Record<string, Profile>> {
  const unique = Array.from(new Set(uids.filter(Boolean)));
  if (unique.length === 0) return {};
  const entries = await Promise.all(
    unique.slice(0, 40).map(async (uid) => {
      try {
        const prof = await fetchProfileById(uid);
        return prof ? ([uid, prof] as const) : null;
      } catch {
        return null;
      }
    }),
  );
  const map: Record<string, Profile> = {};
  for (const entry of entries) {
    if (entry) map[entry[0]] = entry[1];
  }
  return map;
}

export async function resizeAvatarImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPEG, PNG, or WebP).');
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error('Image must be 10 MB or smaller.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not decode selected image.'));
      image.src = objectUrl;
    });

    const targetSize = 256;
    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas not supported in this browser.');

    const minSide = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - minSide) / 2;
    const sy = (img.naturalHeight - minSide) / 2;
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);

    let quality = 0.84;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > 210_000 && quality > 0.35) {
      quality -= 0.12;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    if (dataUrl.length > 218_000) {
      throw new Error('Profile image is still too large after compression.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function updateOwnProfile(
  uid: string,
  updates: { bio: string; avatarUrl: string | null; color?: string },
): Promise<{ bio: string; avatarUrl: string | null; color?: string }> {
  const db = getFirestoreDb();
  const path = `profiles/${uid}`;
  const cleanBio = updates.bio.trim().slice(0, 240);
  const payload: Record<string, unknown> = {
    bio: cleanBio,
    avatarUrl: updates.avatarUrl,
  };
  if (updates.color && /^#[0-9A-Fa-f]{6}$/.test(updates.color)) {
    payload.color = updates.color;
  }
  try {
    await updateDoc(doc(db, 'profiles', uid), payload);
    return {
      bio: cleanBio,
      avatarUrl: updates.avatarUrl,
      ...(payload.color ? { color: String(payload.color) } : {}),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function mapUserChatDoc(docSnap: QueryDocumentSnapshot<DocumentData>): ChatSummary {
  const data = docSnap.data();
  const type = data.type === 'dm' ? ('dm' as const) : ('group' as const);
  const visibility: GroupVisibility = data.visibility === 'private' ? 'private' : 'public';
  return {
    id: docSnap.id,
    type,
    visibility,
    name: data.name ? String(data.name) : null,
    description: data.description ? String(data.description) : null,
    createdAt: toIso(data.joinedAt),
    lastMessageAt: toNullableIso(data.lastMessageAt),
    lastMessagePreview: data.lastMessagePreview ? String(data.lastMessagePreview) : null,
    lastSenderId: data.lastSenderId ? String(data.lastSenderId) : null,
    lastSenderUsername: data.lastSenderUsername ? String(data.lastSenderUsername) : null,
    lastReadAt: toNullableIso(data.lastReadAt),
    isFavorite: Boolean(data.isFavorite),
    pinned: Boolean(data.pinned),
    muted: Boolean(data.muted),
    archived: Boolean(data.archived),
    markedUnread: Boolean(data.markedUnread),
    partner:
      type === 'dm' && data.partnerId
        ? {
            id: String(data.partnerId),
            username: String(data.partnerUsername ?? 'Anonymous'),
            color: String(data.partnerColor ?? '#6366F1'),
            bio: '',
            avatarUrl: null,
            usernameHistory: [],
            banned: false,
            lastUsernameChangeAt: null,
          }
        : null,
  };
}

export async function fetchMyChats(uid: string): Promise<ChatSummary[]> {
  const db = getFirestoreDb();
  const path = `profiles/${uid}/myChats`;
  try {
    const q = query(collection(db, 'profiles', uid, 'myChats'), orderBy('joinedAt', 'desc'));
    const snap = await getDocs(q);

    const baseChats: ChatSummary[] = snap.docs.map(mapUserChatDoc);

    const partnerIds = baseChats
      .map((c) => c.partner?.id)
      .filter((id): id is string => Boolean(id));
    if (partnerIds.length > 0) {
      const profileMap = await fetchProfilesMap(partnerIds);
      for (const chat of baseChats) {
        if (chat.partner && profileMap[chat.partner.id]) {
          chat.partner = profileMap[chat.partner.id];
        }
      }
    }

    return baseChats;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeToMyChats(
  uid: string,
  onChats: (chats: ChatSummary[]) => void,
): () => void {
  const db = getFirestoreDb();
  const path = `profiles/${uid}/myChats`;
  const partnerCache = new Map<string, Profile>();
  const q = query(collection(db, 'profiles', uid, 'myChats'), orderBy('joinedAt', 'desc'));

  return onSnapshot(
    q,
    async (snap) => {
      const baseChats: ChatSummary[] = snap.docs.map(mapUserChatDoc);
      const missingPartnerIds = baseChats
        .map((c) => c.partner?.id)
        .filter((id): id is string => Boolean(id))
        .filter((id) => !partnerCache.has(id));

      if (missingPartnerIds.length > 0) {
        try {
          const fetched = await fetchProfilesMap(missingPartnerIds);
          for (const [id, prof] of Object.entries(fetched)) {
            partnerCache.set(id, prof);
          }
        } catch {
          // keep fallback partner info from myChats
        }
      }

      for (const chat of baseChats) {
        if (chat.partner && partnerCache.has(chat.partner.id)) {
          chat.partner = partnerCache.get(chat.partner.id)!;
        }
      }

      onChats(baseChats);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export function subscribeToChatUpdates(
  chatIds: string[],
  onChatUpdate: (
    chatId: string,
    update: {
      createdBy: string | null;
      visibility: GroupVisibility;
      memberCount: number;
      lastMessageAt: string | null;
      lastMessagePreview: string | null;
      lastSenderId: string | null;
      lastSenderUsername: string | null;
    },
    isInitialSnapshot: boolean,
  ) => void,
): () => void {
  const db = getFirestoreDb();
  const unsubs = chatIds.slice(0, 30).map((chatId) => {
    let firstSnap = true;
    return onSnapshot(
      doc(db, 'chats', chatId),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        const isInitial = firstSnap;
        firstSnap = false;
        onChatUpdate(
          chatId,
          {
            createdBy: data.createdBy ? String(data.createdBy) : null,
            visibility: data.visibility === 'private' ? 'private' : 'public',
            memberCount: typeof data.memberCount === 'number' ? data.memberCount : 1,
            lastMessageAt: toNullableIso(data.lastMessageAt),
            lastMessagePreview: data.lastMessagePreview ? String(data.lastMessagePreview) : null,
            lastSenderId: data.lastSenderId ? String(data.lastSenderId) : null,
            lastSenderUsername: data.lastSenderUsername ? String(data.lastSenderUsername) : null,
          },
          isInitial,
        );
      },
      () => {
        // Ignore transient permission errors if membership just changed
      },
    );
  });

  return () => {
    for (const unsub of unsubs) unsub();
  };
}

export const subscribeToGroupUpdates = subscribeToChatUpdates;

export function subscribeToAdminJoinRequests(
  groupIds: string[],
  onPendingUpdate: (chatId: string, requests: JoinRequest[], isInitial: boolean) => void,
): () => void {
  const db = getFirestoreDb();
  const unsubs = groupIds.slice(0, 15).map((chatId) => {
    let firstSnap = true;
    const q = query(
      collection(db, 'chats', chatId, 'joinRequests'),
      where('status', '==', 'pending'),
    );
    return onSnapshot(
      q,
      (snap) => {
        const isInitial = firstSnap;
        firstSnap = false;
        const reqs: JoinRequest[] = snap.docs.map((docSnap) => {
          const data = docSnap.data();
          return {
            userId: String(data.userId ?? docSnap.id),
            username: String(data.username ?? 'Anonymous'),
            color: String(data.color ?? '#6366F1'),
            status: 'pending',
            createdAt: toIso(data.createdAt),
            updatedAt: toIso(data.updatedAt),
          };
        });
        onPendingUpdate(chatId, reqs, isInitial);
      },
      () => {
        // ignore non-admin or removed room errors
      },
    );
  });

  return () => {
    for (const unsub of unsubs) unsub();
  };
}

export async function markChatDelivered(uid: string, chatId: string): Promise<void> {
  const db = getFirestoreDb();
  const receiptRef = doc(db, 'chats', chatId, 'readReceipts', uid);
  try {
    const snap = await getDoc(receiptRef);
    if (snap.exists()) {
      const existingData = snap.data();
      await updateDoc(receiptRef, {
        userId: uid,
        lastReadAt: existingData.lastReadAt ?? null,
        lastDeliveredAt: serverTimestamp(),
      });
    } else {
      await setDoc(receiptRef, {
        userId: uid,
        lastReadAt: null,
        lastDeliveredAt: serverTimestamp(),
      });
    }
  } catch {
    // Best-effort delivery acknowledgement; ignore if membership just changed
  }
}

export async function markChatRead(uid: string, chatId: string): Promise<void> {
  const db = getFirestoreDb();
  await Promise.allSettled([
    updateDoc(doc(db, 'profiles', uid, 'myChats', chatId), {
      lastReadAt: serverTimestamp(),
      markedUnread: false,
    }),
    setDoc(doc(db, 'chats', chatId, 'readReceipts', uid), {
      userId: uid,
      lastReadAt: serverTimestamp(),
      lastDeliveredAt: serverTimestamp(),
    }),
  ]);
}

export async function updateChatPreferences(
  uid: string,
  chatId: string,
  prefs: {
    isFavorite?: boolean;
    pinned?: boolean;
    muted?: boolean;
    archived?: boolean;
    markedUnread?: boolean;
  },
): Promise<void> {
  const db = getFirestoreDb();
  const path = `profiles/${uid}/myChats/${chatId}`;
  const payload: Record<string, boolean> = {};
  if (typeof prefs.isFavorite === 'boolean') payload.isFavorite = prefs.isFavorite;
  if (typeof prefs.pinned === 'boolean') payload.pinned = prefs.pinned;
  if (typeof prefs.muted === 'boolean') payload.muted = prefs.muted;
  if (typeof prefs.archived === 'boolean') payload.archived = prefs.archived;
  if (typeof prefs.markedUnread === 'boolean') payload.markedUnread = prefs.markedUnread;
  if (Object.keys(payload).length === 0) return;

  try {
    await updateDoc(doc(db, 'profiles', uid, 'myChats', chatId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeChatFromMyList(uid: string, chatId: string): Promise<void> {
  const db = getFirestoreDb();
  const path = `profiles/${uid}/myChats/${chatId}`;
  try {
    await deleteDoc(doc(db, 'profiles', uid, 'myChats', chatId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchUnreadCountForChat(
  chatId: string,
  lastReadAt: string | null | undefined,
): Promise<number> {
  const db = getFirestoreDb();
  try {
    const q = lastReadAt
      ? query(
          collection(db, 'chats', chatId, 'messages'),
          where('createdAt', '>', Timestamp.fromDate(new Date(lastReadAt))),
        )
      : collection(db, 'chats', chatId, 'messages');
    const snap = await getCountFromServer(q);
    return snap.data().count;
  } catch {
    return 1;
  }
}

export async function fetchQuickContacts(
  currentUserId: string,
  blockedUserIds: Set<string>,
): Promise<Profile[]> {
  const db = getFirestoreDb();
  try {
    const q = query(collection(db, 'profiles'), where('banned', '==', false), limit(24));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => mapProfileData(docSnap.id, docSnap.data()))
      .filter((p) => p.id !== currentUserId && !blockedUserIds.has(p.id))
      .slice(0, 12);
  } catch {
    return [];
  }
}

export async function fetchChatMetadata(chatId: string): Promise<{
  createdBy: string | null;
  visibility: GroupVisibility;
  memberCount: number;
} | null> {
  const db = getFirestoreDb();
  const path = `chats/${chatId}`;
  try {
    const snap = await getDoc(doc(db, 'chats', chatId));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      createdBy: data.createdBy ? String(data.createdBy) : null,
      visibility: data.visibility === 'private' ? 'private' : 'public',
      memberCount: typeof data.memberCount === 'number' ? data.memberCount : 1,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function searchGroups(
  queryText: string,
  memberChatIds: Set<string>,
): Promise<GroupSearchResult[]> {
  const db = getFirestoreDb();
  const path = 'chats';
  try {
    const q = query(collection(db, 'chats'), where('type', '==', 'group'), limit(50));
    const snap = await getDocs(q);
    const normalized = queryText.trim().toLowerCase();

    const groups: GroupSearchResult[] = snap.docs
      .map((docSnap) => {
        const data = docSnap.data();
        const visibility: GroupVisibility = data.visibility === 'private' ? 'private' : 'public';
        return {
          id: docSnap.id,
          name: String(data.name ?? 'Group'),
          description: data.description ? String(data.description) : null,
          visibility,
          createdBy: String(data.createdBy ?? ''),
          memberCount: typeof data.memberCount === 'number' ? data.memberCount : 1,
          isMember: memberChatIds.has(docSnap.id),
          createdAt: toIso(data.createdAt),
        };
      })
      .filter((g) => {
        if (!normalized) return true;
        return (
          g.name.toLowerCase().includes(normalized) ||
          (g.description ?? '').toLowerCase().includes(normalized)
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return groups;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMyJoinRequestsMap(
  groupIds: string[],
  uid: string,
): Promise<Record<string, JoinRequestStatus>> {
  const db = getFirestoreDb();
  const entries = await Promise.all(
    groupIds.slice(0, 30).map(async (chatId) => {
      try {
        const snap = await getDoc(doc(db, 'chats', chatId, 'joinRequests', uid));
        if (!snap.exists()) return null;
        const status = snap.data().status;
        if (status === 'pending' || status === 'approved' || status === 'declined') {
          return [chatId, status] as const;
        }
        return null;
      } catch {
        return null;
      }
    }),
  );
  const map: Record<string, JoinRequestStatus> = {};
  for (const item of entries) {
    if (item) map[item[0]] = item[1];
  }
  return map;
}

export async function requestJoinPrivateGroup(profile: Profile, chatId: string): Promise<void> {
  const db = getFirestoreDb();
  const path = `chats/${chatId}/joinRequests/${profile.id}`;
  const reqRef = doc(db, 'chats', chatId, 'joinRequests', profile.id);

  let existingSnap;
  try {
    existingSnap = await getDoc(reqRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  try {
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (existingData.status === 'pending') {
        return;
      }
      await updateDoc(reqRef, {
        status: 'pending',
        username: profile.username,
        color: profile.color,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(reqRef, {
        userId: profile.id,
        username: profile.username,
        color: profile.color,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchPendingJoinRequests(chatId: string): Promise<JoinRequest[]> {
  const db = getFirestoreDb();
  const path = `chats/${chatId}/joinRequests`;
  try {
    const q = query(
      collection(db, 'chats', chatId, 'joinRequests'),
      where('status', '==', 'pending'),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => {
        const data = docSnap.data();
        return {
          userId: String(data.userId ?? docSnap.id),
          username: String(data.username ?? 'Anonymous'),
          color: String(data.color ?? '#6366F1'),
          status: 'pending' as JoinRequestStatus,
          createdAt: toIso(data.createdAt),
          updatedAt: toIso(data.updatedAt),
        };
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function approveJoinRequest(chatId: string, req: JoinRequest): Promise<void> {
  const db = getFirestoreDb();
  const chatPath = `chats/${chatId}`;

  let chatSnap;
  try {
    chatSnap = await getDoc(doc(db, 'chats', chatId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, chatPath);
  }
  if (!chatSnap.exists()) {
    throw new Error('Group no longer exists.');
  }
  const chatData = chatSnap.data();

  let memberSnap;
  try {
    memberSnap = await getDoc(doc(db, 'chats', chatId, 'members', req.userId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${chatPath}/members/${req.userId}`);
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'chats', chatId, 'joinRequests', req.userId), {
    status: 'approved',
    updatedAt: serverTimestamp(),
  });

  if (!memberSnap.exists()) {
    batch.set(doc(db, 'chats', chatId, 'members', req.userId), {
      userId: req.userId,
      username: req.username,
      color: req.color,
      joinedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'chats', chatId), {
      memberCount: (typeof chatData.memberCount === 'number' ? chatData.memberCount : 0) + 1,
    });
  }

  batch.set(doc(db, 'profiles', req.userId, 'myChats', chatId), {
    chatId,
    type: 'group',
    visibility: chatData.visibility === 'private' ? 'private' : 'public',
    name: String(chatData.name ?? 'Group'),
    description: chatData.description ? String(chatData.description) : null,
    partnerId: null,
    partnerUsername: null,
    partnerColor: null,
    joinedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${chatPath}/joinRequests/${req.userId}`);
  }
}

export async function declineJoinRequest(chatId: string, requesterId: string): Promise<void> {
  const db = getFirestoreDb();
  const path = `chats/${chatId}/joinRequests/${requesterId}`;
  try {
    await updateDoc(doc(db, 'chats', chatId, 'joinRequests', requesterId), {
      status: 'declined',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function searchUsers(
  queryText: string,
  currentUserId: string,
  blockedUserIds: Set<string>,
): Promise<Profile[]> {
  const db = getFirestoreDb();
  const path = 'profiles';
  try {
    const q = query(collection(db, 'profiles'), where('banned', '==', false), limit(100));
    const snap = await getDocs(q);
    const normalized = queryText.trim().toLowerCase();

    return snap.docs
      .map((docSnap) => mapProfileData(docSnap.id, docSnap.data()))
      .filter((p) => {
        if (p.id === currentUserId || blockedUserIds.has(p.id)) return false;
        if (!normalized) return true;
        return p.username.toLowerCase().includes(normalized);
      })
      .sort((a, b) => a.username.localeCompare(b.username))
      .slice(0, 30);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createGroup(
  profile: Profile,
  name: string,
  description: string,
  visibility: GroupVisibility = 'public',
): Promise<string> {
  const db = getFirestoreDb();
  const cleanName = name.trim();
  const cleanDesc = description.trim() || null;
  const chatRef = doc(collection(db, 'chats'));

  const batch = writeBatch(db);
  batch.set(chatRef, {
    type: 'group',
    visibility,
    name: cleanName,
    description: cleanDesc,
    dmKey: null,
    createdBy: profile.id,
    memberCount: 1,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'chats', chatRef.id, 'members', profile.id), {
    userId: profile.id,
    username: profile.username,
    color: profile.color,
    joinedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'profiles', profile.id, 'myChats', chatRef.id), {
    chatId: chatRef.id,
    type: 'group',
    visibility,
    name: cleanName,
    description: cleanDesc,
    partnerId: null,
    partnerUsername: null,
    partnerColor: null,
    joinedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return chatRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `chats/${chatRef.id}`);
  }
}

export async function joinGroup(profile: Profile, chatId: string): Promise<void> {
  const db = getFirestoreDb();
  const chatPath = `chats/${chatId}`;

  let chatSnap;
  try {
    chatSnap = await getDoc(doc(db, 'chats', chatId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, chatPath);
  }

  if (!chatSnap.exists()) {
    throw new Error('Group not found.');
  }
  const chatData = chatSnap.data();
  if (chatData.visibility === 'private') {
    throw new Error('This is a private group. Request approval from the group admin.');
  }

  let memberSnap;
  try {
    memberSnap = await getDoc(doc(db, 'chats', chatId, 'members', profile.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${chatPath}/members/${profile.id}`);
  }

  const batch = writeBatch(db);
  if (!memberSnap.exists()) {
    batch.set(doc(db, 'chats', chatId, 'members', profile.id), {
      userId: profile.id,
      username: profile.username,
      color: profile.color,
      joinedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'chats', chatId), {
      memberCount: (typeof chatData.memberCount === 'number' ? chatData.memberCount : 0) + 1,
    });
  }

  batch.set(doc(db, 'profiles', profile.id, 'myChats', chatId), {
    chatId,
    type: 'group',
    visibility: 'public',
    name: String(chatData.name ?? 'Group'),
    description: chatData.description ? String(chatData.description) : null,
    partnerId: null,
    partnerUsername: null,
    partnerColor: null,
    joinedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, chatPath);
  }
}

export async function leaveGroup(uid: string, chatId: string): Promise<void> {
  const db = getFirestoreDb();
  const chatPath = `chats/${chatId}`;

  let chatSnap;
  try {
    chatSnap = await getDoc(doc(db, 'chats', chatId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, chatPath);
  }

  const currentCount =
    chatSnap.exists() && typeof chatSnap.data().memberCount === 'number'
      ? chatSnap.data().memberCount
      : 1;

  const batch = writeBatch(db);
  batch.delete(doc(db, 'chats', chatId, 'members', uid));
  if (chatSnap.exists()) {
    batch.update(doc(db, 'chats', chatId), {
      memberCount: Math.max(0, currentCount - 1),
    });
  }
  batch.delete(doc(db, 'profiles', uid, 'myChats', chatId));

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, chatPath);
  }
}

export async function removeGroupMember(chatId: string, targetUserId: string): Promise<void> {
  const db = getFirestoreDb();
  const chatPath = `chats/${chatId}`;

  let chatSnap;
  try {
    chatSnap = await getDoc(doc(db, 'chats', chatId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, chatPath);
  }

  if (!chatSnap.exists()) {
    throw new Error('Group not found.');
  }
  const chatData = chatSnap.data();
  if (chatData.type !== 'group') {
    throw new Error('Members can only be removed from groups.');
  }
  const currentCount = typeof chatData.memberCount === 'number' ? chatData.memberCount : 1;

  const batch = writeBatch(db);
  batch.delete(doc(db, 'chats', chatId, 'members', targetUserId));
  batch.update(doc(db, 'chats', chatId), {
    memberCount: Math.max(1, currentCount - 1),
  });
  batch.delete(doc(db, 'profiles', targetUserId, 'myChats', chatId));

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${chatPath}/members/${targetUserId}`);
  }
}

export async function startDm(profile: Profile, targetUserId: string): Promise<string> {
  if (!targetUserId || targetUserId === profile.id) {
    throw new Error('Cannot start a direct message with yourself.');
  }

  const db = getFirestoreDb();
  const sortedIds = [profile.id, targetUserId].sort();
  const dmKey = `${sortedIds[0]}_${sortedIds[1]}`;
  const dmChatId = `dm_${dmKey}`;

  try {
    const existingLink = await getDoc(doc(db, 'profiles', profile.id, 'myChats', dmChatId));
    if (existingLink.exists()) {
      return dmChatId;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `profiles/${profile.id}/myChats/${dmChatId}`);
  }

  try {
    const myBlockSnap = await getDoc(doc(db, 'profiles', profile.id, 'blocks', targetUserId));
    if (myBlockSnap.exists()) {
      throw new Error('Unblock this user before starting a direct chat.');
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('Unblock this user')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `profiles/${profile.id}/blocks/${targetUserId}`);
  }

  let targetSnap;
  try {
    targetSnap = await getDoc(doc(db, 'profiles', targetUserId));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `profiles/${targetUserId}`);
  }

  if (!targetSnap.exists()) {
    throw new Error('User not found.');
  }
  const targetData = targetSnap.data();
  if (targetData.banned === true) {
    throw new Error('Cannot start a direct chat because this account is currently restricted.');
  }
  const targetUsername = String(targetData.username ?? 'Anonymous');
  const rawTargetColor = String(targetData.color ?? '#6366F1');
  const targetColor = /^#[0-9A-Fa-f]{6}$/.test(rawTargetColor) ? rawTargetColor : '#6366F1';
  const myColor = /^#[0-9A-Fa-f]{6}$/.test(profile.color) ? profile.color : '#6366F1';

  // Check if the DM conversation already exists (e.g. removed from chat list earlier)
  let existingChatSnap = null;
  try {
    existingChatSnap = await getDoc(doc(db, 'chats', dmChatId));
  } catch {
    existingChatSnap = null;
  }

  if (existingChatSnap?.exists()) {
    const existingChatData = existingChatSnap.data();
    let myMemberExists = true;
    try {
      const myMemberSnap = await getDoc(doc(db, 'chats', dmChatId, 'members', profile.id));
      myMemberExists = myMemberSnap.exists();
    } catch {
      myMemberExists = false;
    }

    const restoreBatch = writeBatch(db);
    if (!myMemberExists) {
      const currentCount =
        typeof existingChatData.memberCount === 'number' ? existingChatData.memberCount : 1;
      restoreBatch.set(doc(db, 'chats', dmChatId, 'members', profile.id), {
        userId: profile.id,
        username: profile.username,
        color: myColor,
        joinedAt: serverTimestamp(),
      });
      restoreBatch.update(doc(db, 'chats', dmChatId), {
        memberCount: Math.min(2, currentCount + 1),
      });
    }

    restoreBatch.set(doc(db, 'profiles', profile.id, 'myChats', dmChatId), {
      chatId: dmChatId,
      type: 'dm',
      name: null,
      description: null,
      partnerId: targetUserId,
      partnerUsername: targetUsername,
      partnerColor: targetColor,
      ...(existingChatData.lastMessageAt ? { lastMessageAt: existingChatData.lastMessageAt } : {}),
      ...(existingChatData.lastMessagePreview
        ? { lastMessagePreview: existingChatData.lastMessagePreview }
        : {}),
      ...(existingChatData.lastSenderId ? { lastSenderId: existingChatData.lastSenderId } : {}),
      ...(existingChatData.lastSenderUsername
        ? { lastSenderUsername: existingChatData.lastSenderUsername }
        : {}),
      joinedAt: serverTimestamp(),
    });

    try {
      await restoreBatch.commit();
      return dmChatId;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `profiles/${profile.id}/myChats/${dmChatId}`);
    }
  }

  const batch = writeBatch(db);
  batch.set(doc(db, 'chats', dmChatId), {
    type: 'dm',
    name: null,
    description: null,
    dmKey,
    createdBy: profile.id,
    memberCount: 2,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'chats', dmChatId, 'members', profile.id), {
    userId: profile.id,
    username: profile.username,
    color: myColor,
    joinedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'chats', dmChatId, 'members', targetUserId), {
    userId: targetUserId,
    username: targetUsername,
    color: targetColor,
    joinedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'profiles', profile.id, 'myChats', dmChatId), {
    chatId: dmChatId,
    type: 'dm',
    name: null,
    description: null,
    partnerId: targetUserId,
    partnerUsername: targetUsername,
    partnerColor: targetColor,
    joinedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'profiles', targetUserId, 'myChats', dmChatId), {
    chatId: dmChatId,
    type: 'dm',
    name: null,
    description: null,
    partnerId: profile.id,
    partnerUsername: profile.username,
    partnerColor: myColor,
    joinedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return dmChatId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `chats/${dmChatId}`);
  }
}

export async function fetchChatMembers(chatId: string): Promise<Profile[]> {
  const db = getFirestoreDb();
  const path = `chats/${chatId}/members`;
  try {
    const snap = await getDocs(collection(db, 'chats', chatId, 'members'));
    const baseMembers = snap.docs.map((docSnap) => {
      const data = docSnap.data();
      return {
        id: String(data.userId ?? docSnap.id),
        username: String(data.username ?? 'Anonymous'),
        color: String(data.color ?? '#6366F1'),
        bio: '',
        avatarUrl: null,
        usernameHistory: [],
        banned: false,
        lastUsernameChangeAt: null,
      } satisfies Profile;
    });

    const profileMap = await fetchProfilesMap(baseMembers.map((m) => m.id));
    return baseMembers
      .map((m) => profileMap[m.id] ?? m)
      .sort((a, b) => a.username.localeCompare(b.username));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function isMessageActiveAfterSeen(msg: ChatMessage, nowMs: number): boolean {
  if (msg.seenAt) {
    if (msg.expiresAt) {
      const expMs = new Date(msg.expiresAt).getTime();
      if (!Number.isNaN(expMs)) return expMs > nowMs;
    }
    const seenMs = new Date(msg.seenAt).getTime();
    if (!Number.isNaN(seenMs)) {
      return seenMs + TWENTY_FOUR_HOURS_MS > nowMs;
    }
  }
  // Unseen messages stay until seen regardless of age.
  return true;
}

export async function cleanupExpiredSeenMessages(
  chatId: string,
  messages: ChatMessage[],
): Promise<void> {
  const nowMs = Date.now();
  const expired = messages.filter((m) => Boolean(m.seenAt) && !isMessageActiveAfterSeen(m, nowMs));
  if (expired.length === 0) return;

  const db = getFirestoreDb();
  await Promise.allSettled(
    expired.slice(0, 25).map((m) => deleteDoc(doc(db, 'chats', chatId, 'messages', m.id))),
  );
}

export async function markMessagesAsSeen(
  chatId: string,
  currentUserId: string,
  messages: ChatMessage[],
): Promise<void> {
  const unseenIncoming = messages.filter(
    (m) => m.senderId !== currentUserId && !m.seenAt && !m.pending,
  );
  if (unseenIncoming.length === 0) return;

  const db = getFirestoreDb();
  const expiresAt = Timestamp.fromMillis(Date.now() + TWENTY_FOUR_HOURS_MS);
  await Promise.allSettled(
    unseenIncoming.slice(0, 50).map((m) =>
      updateDoc(doc(db, 'chats', chatId, 'messages', m.id), {
        seenAt: serverTimestamp(),
        expiresAt,
      }),
    ),
  );
}

export function subscribeToLatestMessages(
  chatId: string,
  onMessages: (
    latestMessages: ChatMessage[],
    oldestSnapshot: QueryDocumentSnapshot<DocumentData> | null,
    hasMore: boolean,
  ) => void,
): () => void {
  const db = getFirestoreDb();
  const path = `chats/${chatId}/messages`;
  const q = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(50),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const nowMs = Date.now();
      const docs = snapshot.docs;
      const oldestSnapshot = docs.length > 0 ? docs[docs.length - 1] : null;
      const mapped = [...docs].reverse().map((d) => mapMessageDoc(chatId, d));
      const expired = mapped.filter((m) => Boolean(m.seenAt) && !isMessageActiveAfterSeen(m, nowMs));
      if (expired.length > 0) {
        void cleanupExpiredSeenMessages(chatId, expired);
      }
      const messages = mapped.filter((m) => isMessageActiveAfterSeen(m, nowMs));

      onMessages(messages, oldestSnapshot, docs.length === 50);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    },
  );
}

export async function fetchOlderMessages(
  chatId: string,
  oldestDoc: QueryDocumentSnapshot<DocumentData>,
  pageSize = 50,
): Promise<{
  messages: ChatMessage[];
  oldestDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const db = getFirestoreDb();
  const path = `chats/${chatId}/messages`;
  try {
    const q = query(
      collection(db, 'chats', chatId, 'messages'),
      orderBy('createdAt', 'desc'),
      startAfter(oldestDoc),
      limit(pageSize),
    );
    const snap = await getDocs(q);
    const nowMs = Date.now();
    const docs = snap.docs;
    const nextOldest = docs.length > 0 ? docs[docs.length - 1] : null;
    const mapped = [...docs].reverse().map((d) => mapMessageDoc(chatId, d));
    const expired = mapped.filter((m) => Boolean(m.seenAt) && !isMessageActiveAfterSeen(m, nowMs));
    if (expired.length > 0) {
      void cleanupExpiredSeenMessages(chatId, expired);
    }
    const messages = mapped.filter((m) => isMessageActiveAfterSeen(m, nowMs));

    return {
      messages,
      oldestDoc: nextOldest,
      hasMore: docs.length === pageSize,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x2000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 180) || 'file';
}

export async function compressOversizedImage(
  file: File,
  maxBytes = MAX_ATTACHMENT_BYTES,
): Promise<File> {
  if (file.size <= maxBytes) return file;
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.type === 'image/svg+xml') {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not decode image.'));
      image.src = objectUrl;
    });

    const maxDimCandidates = [2560, 1920, 1440, 1080];
    const qualityCandidates = [0.86, 0.72, 0.56];
    const outType = file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const ext = outType === 'image/webp' ? 'webp' : 'jpg';

    for (const maxDim of maxDimCandidates) {
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.drawImage(img, 0, 0, width, height);

      for (const quality of qualityCandidates) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, outType, quality),
        );
        if (blob && blob.size > 0 && blob.size <= maxBytes) {
          const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
          return new File([blob], `${baseName}.${ext}`, { type: outType });
        }
      }
    }
    return file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function sendMessage(
  chatId: string,
  profile: Profile,
  body: string,
  attachmentInput?: { file: File; kind: AttachmentKind },
  dmPartnerId?: string | null,
  options?: { replyTo?: ReplyMeta | null; forwarded?: boolean },
): Promise<void> {
  const db = getFirestoreDb();
  const msgRef = doc(collection(db, 'chats', chatId, 'messages'));
  const rateLimitRef = doc(db, 'rateLimits', profile.id);
  const path = `chats/${chatId}/messages/${msgRef.id}`;

  if (attachmentInput) {
    if (attachmentInput.file.size <= 0) {
      throw new Error('Selected file is empty.');
    }
    if (attachmentInput.file.size > MAX_ATTACHMENT_BYTES) {
      throw new Error('File exceeds the 10 MB limit.');
    }

    // Verify membership before uploading attachment chunks to avoid orphaned chunks
    try {
      const memberSnap = await getDoc(doc(db, 'chats', chatId, 'members', profile.id));
      if (!memberSnap.exists()) {
        throw new Error('You are not currently a member of this chat.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('not currently a member')) {
        throw err;
      }
    }
  }

  let rateSnap;
  try {
    rateSnap = await getDoc(rateLimitRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `rateLimits/${profile.id}`);
  }

  const nowMs = Date.now();
  let nextWindowStart: unknown = serverTimestamp();
  let nextCount = 1;
  let hadActiveRateDoc = false;

  if (rateSnap.exists()) {
    hadActiveRateDoc = true;
    const data = rateSnap.data();
    const existingStart = data.windowStart as Timestamp | undefined;
    const existingCount = typeof data.count === 'number' ? data.count : 0;
    const startMs = existingStart ? existingStart.toMillis() : 0;

    if (startMs > 0 && nowMs - startMs < 10_000) {
      if (existingCount >= MAX_MESSAGES_PER_10S) {
        throw new Error(`Slow down: max ${MAX_MESSAGES_PER_10S} messages per 10 seconds.`);
      }
      nextWindowStart = existingStart;
      nextCount = existingCount + 1;
    }
  }

  let attachmentMeta: AttachmentMeta | null = null;
  if (attachmentInput) {
    const { file, kind } = attachmentInput;
    const buffer = await file.arrayBuffer();
    const base64 = arrayBufferToBase64(buffer);
    const chunks: string[] = [];
    for (let i = 0; i < base64.length; i += CHUNK_CHAR_SIZE) {
      chunks.push(base64.slice(i, i + CHUNK_CHAR_SIZE));
    }
    if (chunks.length === 0 || chunks.length > MAX_ATTACHMENT_CHUNKS) {
      throw new Error('File exceeds the 10 MB limit.');
    }

    const attachmentId = doc(collection(db, 'chats', chatId, 'messages')).id;
    const isViewOnce = kind === 'view_once_photo';

    try {
      // Upload chunks in small batches of 3 to prevent WebChannel congestion on large files
      for (let i = 0; i < chunks.length; i += 3) {
        const slice = chunks.slice(i, i + 3);
        await Promise.all(
          slice.map((chunkData, offset) => {
            const idx = i + offset;
            return setDoc(
              doc(db, 'chats', chatId, 'attachments', attachmentId, 'chunks', String(idx)),
              {
                messageId: msgRef.id,
                senderId: profile.id,
                index: idx,
                isViewOnce,
                data: chunkData,
                createdAt: serverTimestamp(),
              },
            );
          }),
        );
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `chats/${chatId}/attachments/${attachmentId}`);
    }

    attachmentMeta = {
      id: attachmentId,
      kind,
      fileName: sanitizeFileName(file.name),
      mimeType: (file.type || 'application/octet-stream').slice(0, 120),
      sizeBytes: file.size,
      chunkCount: chunks.length,
    };
  }

  const trimmedBody = body.trim();
  const previewText = (
    trimmedBody
      ? trimmedBody
      : attachmentMeta?.kind === 'view_once_photo'
        ? 'Sent a view-once photo'
        : attachmentMeta?.kind === 'photo'
          ? 'Sent a photo'
          : attachmentMeta
            ? `Sent file: ${attachmentMeta.fileName}`
            : ''
  ).slice(0, 140);

  const cleanReplyTo = options?.replyTo
    ? {
        messageId: options.replyTo.messageId,
        senderUsername: options.replyTo.senderUsername,
        snippet: options.replyTo.snippet.slice(0, 160),
      }
    : null;

  const commitBatch = async (winStart: unknown, countVal: number) => {
    const batch = writeBatch(db);
    batch.set(msgRef, {
      senderId: profile.id,
      senderUsername: profile.username,
      senderColor: profile.color,
      body,
      ...(attachmentMeta ? { attachment: attachmentMeta } : {}),
      ...(cleanReplyTo ? { replyTo: cleanReplyTo } : {}),
      ...(options?.forwarded ? { forwarded: true } : {}),
      createdAt: serverTimestamp(),
      seenAt: null,
      expiresAt: null,
    });
    batch.set(rateLimitRef, {
      uid: profile.id,
      windowStart: winStart,
      count: countVal,
      lastMessageId: msgRef.id,
    });
    batch.update(doc(db, 'chats', chatId), {
      lastMessageAt: serverTimestamp(),
      lastMessagePreview: previewText,
      lastSenderId: profile.id,
      lastSenderUsername: profile.username,
    });
    await batch.commit();
  };

  try {
    await commitBatch(nextWindowStart, nextCount);
  } catch (error) {
    const errCode = (error as { code?: string })?.code ?? '';
    const isPermDenied = errCode.includes('permission-denied');
    if (isPermDenied && hadActiveRateDoc) {
      // Handle client/server clock skew across the 10-second rate-limit boundary cleanly
      try {
        const freshRateSnap = await getDoc(rateLimitRef);
        if (freshRateSnap.exists()) {
          const freshData = freshRateSnap.data();
          const freshStart = freshData.windowStart as Timestamp | undefined;
          const freshCount = typeof freshData.count === 'number' ? freshData.count : 0;

          if (nextCount > 1) {
            // We assumed active window; retry with fresh window reset
            await commitBatch(serverTimestamp(), 1);
          } else if (freshStart && freshCount < MAX_MESSAGES_PER_10S) {
            // We assumed window expired, but server is still inside window; retry increment
            await commitBatch(freshStart, freshCount + 1);
          } else if (freshCount >= MAX_MESSAGES_PER_10S) {
            throw new Error(`Slow down: max ${MAX_MESSAGES_PER_10S} messages per 10 seconds.`);
          } else {
            throw error;
          }
        } else {
          await commitBatch(serverTimestamp(), 1);
        }
      } catch (retryError) {
        if (retryError instanceof Error && retryError.message.includes('Slow down:')) {
          throw retryError;
        }
        handleFirestoreError(retryError, OperationType.WRITE, path);
      }
    } else {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  // Best-effort notification preview updates on sender + DM recipient myChats links
  const myChatUpdate = updateDoc(doc(db, 'profiles', profile.id, 'myChats', chatId), {
    lastReadAt: serverTimestamp(),
    markedUnread: false,
    lastMessageAt: serverTimestamp(),
    lastMessagePreview: previewText,
    lastSenderId: profile.id,
    lastSenderUsername: profile.username,
  });

  if (dmPartnerId) {
    const partnerUpdate = updateDoc(doc(db, 'profiles', dmPartnerId, 'myChats', chatId), {
      lastMessageAt: serverTimestamp(),
      lastMessagePreview: previewText,
      lastSenderId: profile.id,
      lastSenderUsername: profile.username,
    });
    await Promise.allSettled([myChatUpdate, partnerUpdate]);
  } else {
    await Promise.allSettled([myChatUpdate]);
  }

  void recordUserActivity(profile.id, 'chat', { incrementMessages: true });
}

export async function setTypingStatus(
  chatId: string,
  profile: Profile,
  isTyping: boolean,
): Promise<void> {
  const db = getFirestoreDb();
  const ref = doc(db, 'chats', chatId, 'typing', profile.id);
  try {
    if (isTyping) {
      await setDoc(ref, {
        userId: profile.id,
        username: profile.username,
        color: profile.color,
        isTyping: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(ref);
    }
  } catch {
    // Non-critical ephemeral typing status; ignore transient network/leave errors
  }
}

export function subscribeToTyping(
  chatId: string,
  onTypingUsers: (participants: TypingParticipant[]) => void,
): () => void {
  const db = getFirestoreDb();
  const q = collection(db, 'chats', chatId, 'typing');
  return onSnapshot(
    q,
    (snapshot) => {
      const list: TypingParticipant[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          userId: String(data.userId ?? docSnap.id),
          username: String(data.username ?? 'Anonymous'),
          color: String(data.color ?? '#6366F1'),
          isTyping: Boolean(data.isTyping),
          updatedAt: toIso(data.updatedAt),
        };
      });
      onTypingUsers(list);
    },
    () => {
      onTypingUsers([]);
    },
  );
}

export async function deleteMessage(chatId: string, messageId: string): Promise<void> {
  const db = getFirestoreDb();
  const path = `chats/${chatId}/messages/${messageId}`;
  try {
    await deleteDoc(doc(db, 'chats', chatId, 'messages', messageId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function toggleMessageReaction(
  chatId: string,
  messageId: string,
  profile: Profile,
  emoji: string,
  currentEmoji?: string | null,
): Promise<void> {
  const db = getFirestoreDb();
  const reactionId = `${messageId}_${profile.id}`;
  const path = `chats/${chatId}/reactions/${reactionId}`;
  const ref = doc(db, 'chats', chatId, 'reactions', reactionId);

  try {
    if (currentEmoji === emoji) {
      await deleteDoc(ref);
    } else {
      await setDoc(ref, {
        messageId,
        userId: profile.id,
        username: profile.username,
        emoji: emoji.slice(0, 16),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeToReactions(
  chatId: string,
  onReactions: (reactions: MessageReaction[]) => void,
): () => void {
  const db = getFirestoreDb();
  return onSnapshot(
    collection(db, 'chats', chatId, 'reactions'),
    (snapshot) => {
      const list: MessageReaction[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          id: docSnap.id,
          messageId: String(data.messageId ?? ''),
          userId: String(data.userId ?? ''),
          username: String(data.username ?? 'Anonymous'),
          emoji: String(data.emoji ?? ''),
          updatedAt: toIso(data.updatedAt),
        };
      });
      onReactions(list);
    },
    () => {
      onReactions([]);
    },
  );
}

export function subscribeToReadReceipts(
  chatId: string,
  onReceipts: (receipts: ChatReadReceipt[]) => void,
): () => void {
  const db = getFirestoreDb();
  return onSnapshot(
    collection(db, 'chats', chatId, 'readReceipts'),
    (snapshot) => {
      const list: ChatReadReceipt[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        const lastReadAt = toNullableIso(data.lastReadAt);
        const lastDeliveredAt = toNullableIso(data.lastDeliveredAt ?? data.lastReadAt);
        return {
          userId: String(data.userId ?? docSnap.id),
          lastDeliveredAt,
          lastReadAt,
        };
      });
      onReceipts(list);
    },
    () => {
      onReceipts([]);
    },
  );
}

export function subscribeToChatsReadReceipts(
  chatIds: string[],
  onReceiptsByChat: (chatId: string, receipts: ChatReadReceipt[]) => void,
): () => void {
  const db = getFirestoreDb();
  const unsubs = chatIds.slice(0, 30).map((chatId) =>
    onSnapshot(
      collection(db, 'chats', chatId, 'readReceipts'),
      (snapshot) => {
        const list: ChatReadReceipt[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          const lastReadAt = toNullableIso(data.lastReadAt);
          const lastDeliveredAt = toNullableIso(data.lastDeliveredAt ?? data.lastReadAt);
          return {
            userId: String(data.userId ?? docSnap.id),
            lastDeliveredAt,
            lastReadAt,
          };
        });
        onReceiptsByChat(chatId, list);
      },
      () => {
        // ignore transient errors when leaving a chat
      },
    ),
  );
  return () => {
    for (const unsub of unsubs) unsub();
  };
}

export async function fetchAttachmentBlobUrl(
  chatId: string,
  attachment: AttachmentMeta,
): Promise<string> {
  const db = getFirestoreDb();
  const basePath = `chats/${chatId}/attachments/${attachment.id}/chunks`;

  try {
    const snaps = await Promise.all(
      Array.from({ length: attachment.chunkCount }, (_, idx) =>
        getDoc(doc(db, 'chats', chatId, 'attachments', attachment.id, 'chunks', String(idx))),
      ),
    );

    const parts: string[] = [];
    for (const snap of snaps) {
      if (!snap.exists()) {
        throw new Error('Attachment data is unavailable or has expired.');
      }
      parts.push(String(snap.data().data ?? ''));
    }

    const blob = base64ToBlob(parts.join(''), attachment.mimeType);
    return URL.createObjectURL(blob);
  } catch (error) {
    if (error instanceof Error && error.message.includes('expired')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, basePath);
  }
}

export async function hasViewedOnceMessage(
  chatId: string,
  messageId: string,
  viewerUid: string,
): Promise<boolean> {
  const db = getFirestoreDb();
  try {
    const snap = await getDoc(doc(db, 'chats', chatId, 'messages', messageId, 'views', viewerUid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function openViewOncePhoto(
  chatId: string,
  messageId: string,
  attachment: AttachmentMeta,
  viewerUid: string,
): Promise<string> {
  const db = getFirestoreDb();
  const viewRef = doc(db, 'chats', chatId, 'messages', messageId, 'views', viewerUid);

  const alreadyViewed = await hasViewedOnceMessage(chatId, messageId, viewerUid);
  if (alreadyViewed) {
    throw new Error('This view-once photo was already opened.');
  }

  // Fetch chunks while view record doesn't exist yet, then lock future reads immediately
  const blobUrl = await fetchAttachmentBlobUrl(chatId, attachment);
  try {
    await setDoc(viewRef, {
      viewerId: viewerUid,
      viewedAt: serverTimestamp(),
    });
  } catch (error) {
    URL.revokeObjectURL(blobUrl);
    handleFirestoreError(error, OperationType.CREATE, `chats/${chatId}/messages/${messageId}/views/${viewerUid}`);
  }

  return blobUrl;
}

const USERNAME_REGEX = /^[A-Za-z0-9_]+$/;

export function validateUsernameInput(raw: string): string {
  const clean = raw.trim();
  if (clean.length < 3 || clean.length > 32) {
    throw new Error('Username must be between 3 and 32 characters.');
  }
  if (!USERNAME_REGEX.test(clean)) {
    throw new Error('Username can only contain letters, numbers, and underscores.');
  }
  return clean;
}

export async function setCustomUsername(
  profile: Profile,
  nextUsernameRaw: string,
): Promise<{
  username: string;
  lastUsernameChangeAt: string;
  usernameHistory: UsernameHistoryEntry[];
}> {
  const nextUsername = validateUsernameInput(nextUsernameRaw);
  if (nextUsername === profile.username) {
    throw new Error('That is already your current username.');
  }

  const db = getFirestoreDb();
  const path = `profiles/${profile.id}`;

  // Prevent accidental duplicate usernames across active accounts
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'profiles'), where('banned', '==', false), limit(100)),
    );
    const normalizedTarget = nextUsername.toLowerCase();
    const conflict = existingSnap.docs.some(
      (d) =>
        d.id !== profile.id &&
        String(d.data().username ?? '').toLowerCase() === normalizedTarget,
    );
    if (conflict) {
      throw new Error('That username is already taken. Try another one.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already taken')) {
      throw err;
    }
    // ignore transient list lookup errors and let rules enforce validity
  }

  const nowIso = new Date().toISOString();
  const nextHistory: UsernameHistoryEntry[] = [
    { username: profile.username, changedAt: nowIso },
    ...(profile.usernameHistory ?? []),
  ].slice(0, 20);

  try {
    await updateDoc(doc(db, 'profiles', profile.id), {
      username: nextUsername,
      lastUsernameChangeAt: serverTimestamp(),
      usernameHistory: nextHistory,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return {
    username: nextUsername,
    lastUsernameChangeAt: nowIso,
    usernameHistory: nextHistory,
  };
}

export async function rotateUsername(profile: Profile): Promise<{
  username: string;
  lastUsernameChangeAt: string;
  usernameHistory: UsernameHistoryEntry[];
}> {
  const db = getFirestoreDb();
  const path = `profiles/${profile.id}`;
  const newUsername = generateUsername();
  const nowIso = new Date().toISOString();
  const nextHistory: UsernameHistoryEntry[] = [
    { username: profile.username, changedAt: nowIso },
    ...(profile.usernameHistory ?? []),
  ].slice(0, 20);

  try {
    await updateDoc(doc(db, 'profiles', profile.id), {
      username: newUsername,
      lastUsernameChangeAt: serverTimestamp(),
      usernameHistory: nextHistory,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return {
    username: newUsername,
    lastUsernameChangeAt: nowIso,
    usernameHistory: nextHistory,
  };
}

export function getDisplayName(
  userId: string | null | undefined,
  fallbackUsername: string,
  nicknames: Record<string, string>,
): string {
  if (!userId) return fallbackUsername;
  const nick = nicknames[userId]?.trim();
  return nick || fallbackUsername;
}

export function subscribeToNicknames(
  uid: string,
  onNicknames: (nicknames: Record<string, string>) => void,
): () => void {
  const db = getFirestoreDb();
  const path = `profiles/${uid}/nicknames`;
  return onSnapshot(
    collection(db, 'profiles', uid, 'nicknames'),
    (snap) => {
      const map: Record<string, string> = {};
      for (const docSnap of snap.docs) {
        const data = docSnap.data();
        const targetId = String(data.targetUserId ?? docSnap.id);
        const nick = typeof data.nickname === 'string' ? data.nickname.trim() : '';
        if (targetId && nick) {
          map[targetId] = nick;
        }
      }
      onNicknames(map);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function setFriendNickname(
  ownerId: string,
  targetUserId: string,
  nicknameRaw: string,
): Promise<string> {
  if (!targetUserId || targetUserId === ownerId) {
    throw new Error('Cannot set a nickname for yourself.');
  }
  const clean = nicknameRaw.trim();
  if (clean.length < 1 || clean.length > 32) {
    throw new Error('Nickname must be between 1 and 32 characters.');
  }

  const db = getFirestoreDb();
  const path = `profiles/${ownerId}/nicknames/${targetUserId}`;
  try {
    await setDoc(doc(db, 'profiles', ownerId, 'nicknames', targetUserId), {
      ownerId,
      targetUserId,
      nickname: clean,
      updatedAt: serverTimestamp(),
    });
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeFriendNickname(
  ownerId: string,
  targetUserId: string,
): Promise<void> {
  const db = getFirestoreDb();
  const path = `profiles/${ownerId}/nicknames/${targetUserId}`;
  try {
    await deleteDoc(doc(db, 'profiles', ownerId, 'nicknames', targetUserId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchBlocks(uid: string): Promise<BlockEntry[]> {
  const db = getFirestoreDb();
  const path = `profiles/${uid}/blocks`;
  try {
    const q = query(collection(db, 'profiles', uid, 'blocks'), orderBy('createdAt', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const data = docSnap.data();
      return {
        blockedId: String(data.blockedId ?? docSnap.id),
        blockedUsername: String(data.blockedUsername ?? 'Anonymous'),
        blockedColor: String(data.blockedColor ?? '#64748B'),
        createdAt: toIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function blockUser(
  blockerId: string,
  target: { userId: string; username: string; color?: string },
): Promise<void> {
  const db = getFirestoreDb();
  const path = `profiles/${blockerId}/blocks/${target.userId}`;
  try {
    await setDoc(doc(db, 'profiles', blockerId, 'blocks', target.userId), {
      blockerId,
      blockedId: target.userId,
      blockedUsername: target.username,
      blockedColor: target.color ?? '#64748B',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function unblockUser(blockerId: string, blockedId: string): Promise<void> {
  const db = getFirestoreDb();
  const path = `profiles/${blockerId}/blocks/${blockedId}`;
  try {
    await deleteDoc(doc(db, 'profiles', blockerId, 'blocks', blockedId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function submitReport(params: {
  reporterId: string;
  reportedUserId: string | null;
  chatId: string | null;
  messageId?: string | null;
  reason: string;
}): Promise<void> {
  const db = getFirestoreDb();
  const reportRef = doc(collection(db, 'reports'));
  const path = `reports/${reportRef.id}`;
  try {
    await setDoc(reportRef, {
      reporterId: params.reporterId,
      reportedUserId: params.reportedUserId ?? null,
      chatId: params.chatId ?? null,
      messageId: params.messageId ?? null,
      reason: params.reason.trim(),
      status: 'pending',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeToFavorites(
  uid: string,
  onFavorites: (favorites: FavoriteEntry[]) => void,
): () => void {
  const db = getFirestoreDb();
  const path = `profiles/${uid}/favorites`;
  const q = query(collection(db, 'profiles', uid, 'favorites'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      const list: FavoriteEntry[] = snap.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          targetUserId: String(data.targetUserId ?? docSnap.id),
          username: String(data.username ?? 'Anonymous'),
          color: String(data.color ?? '#6366F1'),
          createdAt: toIso(data.createdAt),
        };
      });
      onFavorites(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function addFavoriteUser(
  ownerId: string,
  target: { userId: string; username: string; color?: string },
): Promise<void> {
  if (!target.userId || target.userId === ownerId) {
    throw new Error('Cannot add yourself to favorites.');
  }
  const db = getFirestoreDb();
  const path = `profiles/${ownerId}/favorites/${target.userId}`;
  try {
    await setDoc(doc(db, 'profiles', ownerId, 'favorites', target.userId), {
      ownerId,
      targetUserId: target.userId,
      username: target.username,
      color: target.color && /^#[0-9A-Fa-f]{6}$/.test(target.color) ? target.color : '#6366F1',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removeFavoriteUser(ownerId: string, targetUserId: string): Promise<void> {
  const db = getFirestoreDb();
  const path = `profiles/${ownerId}/favorites/${targetUserId}`;
  try {
    await deleteDoc(doc(db, 'profiles', ownerId, 'favorites', targetUserId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteOwnAccount(uid: string): Promise<void> {
  const db = getFirestoreDb();

  // 1. Clean up chat memberships and user's myChats links
  const myChatsSnap = await getDocs(collection(db, 'profiles', uid, 'myChats'));
  for (const chatLink of myChatsSnap.docs) {
    const chatId = chatLink.id;
    try {
      const chatSnap = await getDoc(doc(db, 'chats', chatId));
      if (chatSnap.exists()) {
        const memberSnap = await getDoc(doc(db, 'chats', chatId, 'members', uid));
        if (memberSnap.exists()) {
          const currentCount =
            typeof chatSnap.data().memberCount === 'number' ? chatSnap.data().memberCount : 1;
          const batch = writeBatch(db);
          batch.delete(doc(db, 'chats', chatId, 'members', uid));
          batch.update(doc(db, 'chats', chatId), {
            memberCount: Math.max(0, currentCount - 1),
          });
          await batch.commit();
        }
      }
      await Promise.allSettled([
        deleteDoc(doc(db, 'chats', chatId, 'typing', uid)),
        deleteDoc(doc(db, 'chats', chatId, 'readReceipts', uid)),
      ]);
    } catch {
      // Continue deleting remaining links even if a room was already removed
    }
    await deleteDoc(chatLink.ref);
  }

  // 2. Clean up private subcollections (blocks, nicknames, favorites)
  const [blocksSnap, nicknamesSnap, favoritesSnap] = await Promise.all([
    getDocs(collection(db, 'profiles', uid, 'blocks')),
    getDocs(collection(db, 'profiles', uid, 'nicknames')),
    getDocs(collection(db, 'profiles', uid, 'favorites')),
  ]);

  const subDocs = [
    ...blocksSnap.docs,
    ...nicknamesSnap.docs,
    ...favoritesSnap.docs,
  ];
  for (let i = 0; i < subDocs.length; i += 400) {
    const batch = writeBatch(db);
    for (const d of subDocs.slice(i, i + 400)) {
      batch.delete(d.ref);
    }
    await batch.commit();
  }

  // 3. Clean up rate limit state, userActivity & anonymous profile document
  await Promise.allSettled([
    deleteDoc(doc(db, 'rateLimits', uid)),
    deleteDoc(doc(db, 'userActivity', uid)),
  ]);
  try {
    await deleteDoc(doc(db, 'profiles', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `profiles/${uid}`);
  }

  // 4. Delete Firebase Auth account (may trigger Google re-authentication if session is old)
  await deleteCurrentAuthUser();
}

// ---------------------------------------------------------------------------
// Platform Administration, Moderation & Activity Tracking
// ---------------------------------------------------------------------------

export const PRIMARY_ADMIN_EMAIL = '8887ashu@gmail.com';

export function isPrimaryOwnerUser(user: User | null | undefined): boolean {
  if (!user || !user.email || !user.emailVerified) return false;
  return user.email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL;
}

export const DEFAULT_USER_STAFF_ACCESS: StaffAccess = {
  role: 'user',
  isPrimaryOwner: false,
  isAdmin: false,
  isModerator: false,
  isStaff: false,
  canBan: false,
  canManageReports: false,
  canManageRooms: false,
  canManageStaff: false,
  canDeleteUsers: false,
};

export async function ensurePrimaryOwnerAdminRecord(user: User, profile: Profile): Promise<void> {
  if (!isPrimaryOwnerUser(user)) return;
  const db = getFirestoreDb();
  const ref = doc(db, 'admins', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        username: profile.username,
        color: profile.color,
        addedBy: user.uid,
        addedByUsername: profile.username,
        note: 'Primary Platform Owner',
        createdAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking best-effort registration
  }
}

export async function fetchStaffAccess(user: User): Promise<StaffAccess> {
  const isPrimaryOwner = isPrimaryOwnerUser(user);
  if (isPrimaryOwner) {
    return {
      role: 'admin',
      isPrimaryOwner: true,
      isAdmin: true,
      isModerator: false,
      isStaff: true,
      canBan: true,
      canManageReports: true,
      canManageRooms: true,
      canManageStaff: true,
      canDeleteUsers: true,
    };
  }

  const db = getFirestoreDb();
  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    if (adminSnap.exists()) {
      return {
        role: 'admin',
        isPrimaryOwner: false,
        isAdmin: true,
        isModerator: false,
        isStaff: true,
        canBan: true,
        canManageReports: true,
        canManageRooms: true,
        canManageStaff: true,
        canDeleteUsers: true,
      };
    }

    const modSnap = await getDoc(doc(db, 'moderators', user.uid));
    if (modSnap.exists()) {
      const data = modSnap.data();
      return {
        role: 'moderator',
        isPrimaryOwner: false,
        isAdmin: false,
        isModerator: true,
        isStaff: true,
        canBan: Boolean(data.canBan),
        canManageReports: Boolean(data.canManageReports),
        canManageRooms: Boolean(data.canManageRooms),
        canManageStaff: false,
        canDeleteUsers: false,
      };
    }
  } catch {
    return DEFAULT_USER_STAFF_ACCESS;
  }

  return DEFAULT_USER_STAFF_ACCESS;
}

export async function fetchDeletedUserRecord(uid: string): Promise<DeletedUserRecord | null> {
  const db = getFirestoreDb();
  try {
    const snap = await getDoc(doc(db, 'deletedUsers', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid ?? snap.id),
      username: String(data.username ?? 'DeletedUser'),
      reason: typeof data.reason === 'string' ? data.reason : null,
      deletedBy: String(data.deletedBy ?? ''),
      deletedByUsername: String(data.deletedByUsername ?? 'Admin'),
      deletedAt: toIso(data.deletedAt),
    };
  } catch {
    return null;
  }
}

export async function recordUserActivity(
  uid: string,
  screen: AppScreen,
  options?: { newSession?: boolean; incrementMessages?: boolean },
): Promise<void> {
  if (!uid) return;
  const db = getFirestoreDb();
  const ref = doc(db, 'userActivity', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        lastSeenAt: serverTimestamp(),
        sessionCount: 1,
        messagesSentCount: options?.incrementMessages ? 1 : 0,
        lastScreen: screen,
      });
    } else {
      const payload: Record<string, unknown> = {
        lastSeenAt: serverTimestamp(),
        lastScreen: screen,
      };
      if (options?.newSession) {
        payload.sessionCount = increment(1);
      }
      if (options?.incrementMessages) {
        payload.messagesSentCount = increment(1);
      }
      await updateDoc(ref, payload);
    }
  } catch {
    // Telemetry is best-effort and never blocks user messaging or navigation
  }
}

async function writeModerationLog(params: {
  actor: Profile;
  actorRole: 'admin' | 'moderator';
  action: ModerationActionType;
  targetUserId?: string | null;
  targetUsername?: string | null;
  targetChatId?: string | null;
  details: string;
}): Promise<void> {
  const db = getFirestoreDb();
  const logRef = doc(collection(db, 'moderationLogs'));
  const path = `moderationLogs/${logRef.id}`;
  try {
    await setDoc(logRef, {
      actorId: params.actor.id,
      actorUsername: params.actor.username,
      actorRole: params.actorRole,
      action: params.action,
      targetUserId: params.targetUserId ?? null,
      targetUsername: params.targetUsername ?? null,
      targetChatId: params.targetChatId ?? null,
      details: params.details.trim().slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export interface AdminDashboardSnapshot {
  profiles: Profile[];
  admins: AdminRecord[];
  moderators: ModeratorRecord[];
  deletedUsers: DeletedUserRecord[];
  activities: Record<string, UserActivity>;
  reports: ReportEntry[];
  chats: AdminChatRoomSummary[];
  logs: ModerationLog[];
}

export async function fetchAdminDashboardData(): Promise<AdminDashboardSnapshot> {
  const db = getFirestoreDb();

  const [
    profilesSnap,
    adminsSnap,
    modsSnap,
    deletedSnap,
    activitySnap,
    reportsSnap,
    chatsSnap,
    logsSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'profiles'), limit(500))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, 'profiles'),
    ),
    getDocs(collection(db, 'admins')).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, 'admins'),
    ),
    getDocs(collection(db, 'moderators')).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, 'moderators'),
    ),
    getDocs(collection(db, 'deletedUsers')).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, 'deletedUsers'),
    ),
    getDocs(query(collection(db, 'userActivity'), limit(500))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, 'userActivity'),
    ),
    getDocs(query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(200))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, 'reports'),
    ),
    getDocs(query(collection(db, 'chats'), limit(400))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, 'chats'),
    ),
    getDocs(query(collection(db, 'moderationLogs'), orderBy('createdAt', 'desc'), limit(200))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, 'moderationLogs'),
    ),
  ]);

  const profiles = profilesSnap.docs
    .map((d) => mapProfileData(d.id, d.data()))
    .sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());

  const admins: AdminRecord[] = adminsSnap.docs.map((d) => {
    const data = d.data();
    return {
      uid: String(data.uid ?? d.id),
      username: String(data.username ?? 'Admin'),
      color: String(data.color ?? '#6366F1'),
      addedBy: String(data.addedBy ?? ''),
      addedByUsername: String(data.addedByUsername ?? 'Owner'),
      note: typeof data.note === 'string' ? data.note : null,
      createdAt: toIso(data.createdAt),
    };
  });

  const moderators: ModeratorRecord[] = modsSnap.docs.map((d) => {
    const data = d.data();
    return {
      uid: String(data.uid ?? d.id),
      username: String(data.username ?? 'Moderator'),
      color: String(data.color ?? '#6366F1'),
      canBan: Boolean(data.canBan),
      canManageReports: Boolean(data.canManageReports),
      canManageRooms: Boolean(data.canManageRooms),
      note: typeof data.note === 'string' ? data.note : null,
      addedBy: String(data.addedBy ?? ''),
      addedByUsername: String(data.addedByUsername ?? 'Admin'),
      createdAt: toIso(data.createdAt),
    };
  });

  const deletedUsers: DeletedUserRecord[] = deletedSnap.docs
    .map((d) => {
      const data = d.data();
      return {
        uid: String(data.uid ?? d.id),
        username: String(data.username ?? 'RemovedUser'),
        reason: typeof data.reason === 'string' ? data.reason : null,
        deletedBy: String(data.deletedBy ?? ''),
        deletedByUsername: String(data.deletedByUsername ?? 'Admin'),
        deletedAt: toIso(data.deletedAt),
      };
    })
    .sort((a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime());

  const activities: Record<string, UserActivity> = {};
  for (const d of activitySnap.docs) {
    const data = d.data();
    const uid = String(data.uid ?? d.id);
    const rawScreen = String(data.lastScreen ?? 'chat');
    const lastScreen: AppScreen =
      rawScreen === 'profile' ||
      rawScreen === 'settings' ||
      rawScreen === 'terms' ||
      rawScreen === 'admin'
        ? rawScreen
        : 'chat';
    activities[uid] = {
      uid,
      lastSeenAt: toIso(data.lastSeenAt),
      sessionCount: typeof data.sessionCount === 'number' ? data.sessionCount : 0,
      messagesSentCount: typeof data.messagesSentCount === 'number' ? data.messagesSentCount : 0,
      lastScreen,
    };
  }

  const reports: ReportEntry[] = reportsSnap.docs.map((d) => {
    const data = d.data();
    const rawStatus = String(data.status ?? 'pending');
    const status: ReportStatus =
      rawStatus === 'resolved' || rawStatus === 'dismissed' ? rawStatus : 'pending';
    return {
      id: d.id,
      reporterId: String(data.reporterId ?? ''),
      reportedUserId: data.reportedUserId ? String(data.reportedUserId) : null,
      chatId: data.chatId ? String(data.chatId) : null,
      messageId: data.messageId ? String(data.messageId) : null,
      reason: String(data.reason ?? ''),
      status,
      resolvedBy: data.resolvedBy ? String(data.resolvedBy) : null,
      resolvedByUsername: data.resolvedByUsername ? String(data.resolvedByUsername) : null,
      resolutionNote: typeof data.resolutionNote === 'string' ? data.resolutionNote : null,
      resolvedAt: toNullableIso(data.resolvedAt),
      createdAt: toIso(data.createdAt),
    };
  });

  const chats: AdminChatRoomSummary[] = chatsSnap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        type: data.type === 'dm' ? ('dm' as const) : ('group' as const),
        visibility: data.visibility === 'private' ? ('private' as const) : ('public' as const),
        name: data.name ? String(data.name) : null,
        description: data.description ? String(data.description) : null,
        createdBy: String(data.createdBy ?? ''),
        memberCount: typeof data.memberCount === 'number' ? data.memberCount : 0,
        lastMessageAt: toNullableIso(data.lastMessageAt),
        lastMessagePreview: data.lastMessagePreview ? String(data.lastMessagePreview) : null,
        lastSenderId: data.lastSenderId ? String(data.lastSenderId) : null,
        lastSenderUsername: data.lastSenderUsername ? String(data.lastSenderUsername) : null,
        createdAt: toIso(data.createdAt),
      };
    })
    .sort(
      (a, b) =>
        new Date(b.lastMessageAt ?? b.createdAt).getTime() -
        new Date(a.lastMessageAt ?? a.createdAt).getTime(),
    );

  const logs: ModerationLog[] = logsSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      actorId: String(data.actorId ?? ''),
      actorUsername: String(data.actorUsername ?? 'Staff'),
      actorRole: data.actorRole === 'moderator' ? 'moderator' : 'admin',
      action: String(data.action ?? 'ban_user') as ModerationActionType,
      targetUserId: data.targetUserId ? String(data.targetUserId) : null,
      targetUsername: data.targetUsername ? String(data.targetUsername) : null,
      targetChatId: data.targetChatId ? String(data.targetChatId) : null,
      details: String(data.details ?? ''),
      createdAt: toIso(data.createdAt),
    };
  });

  return {
    profiles,
    admins,
    moderators,
    deletedUsers,
    activities,
    reports,
    chats,
    logs,
  };
}

export async function fetchUserTrackingDetails(uid: string): Promise<UserTrackingDetails> {
  const db = getFirestoreDb();
  const [activitySnap, rateSnap, myChatsSnap, blocksSnap] = await Promise.all([
    getDoc(doc(db, 'userActivity', uid)).catch(() => null),
    getDoc(doc(db, 'rateLimits', uid)).catch(() => null),
    getDocs(collection(db, 'profiles', uid, 'myChats')).catch(() => null),
    getDocs(collection(db, 'profiles', uid, 'blocks')).catch(() => null),
  ]);

  let activity: UserActivity | null = null;
  if (activitySnap && activitySnap.exists()) {
    const data = activitySnap.data();
    const rawScreen = String(data.lastScreen ?? 'chat');
    activity = {
      uid,
      lastSeenAt: toIso(data.lastSeenAt),
      sessionCount: typeof data.sessionCount === 'number' ? data.sessionCount : 0,
      messagesSentCount: typeof data.messagesSentCount === 'number' ? data.messagesSentCount : 0,
      lastScreen:
        rawScreen === 'profile' ||
        rawScreen === 'settings' ||
        rawScreen === 'terms' ||
        rawScreen === 'admin'
          ? rawScreen
          : 'chat',
    };
  }

  let rateLimit: UserTrackingDetails['rateLimit'] = null;
  if (rateSnap && rateSnap.exists()) {
    const data = rateSnap.data();
    rateLimit = {
      windowStart: toIso(data.windowStart),
      count: typeof data.count === 'number' ? data.count : 0,
      lastMessageId: String(data.lastMessageId ?? ''),
    };
  }

  const joinedChats: ChatSummary[] = myChatsSnap ? myChatsSnap.docs.map(mapUserChatDoc) : [];

  return {
    activity,
    rateLimit,
    joinedChats,
    blockCount: blocksSnap ? blocksSnap.size : 0,
  };
}

export async function adminBanUser(
  actor: Profile,
  actorRole: 'admin' | 'moderator',
  targetUser: Profile,
  banned: boolean,
  reason?: string,
): Promise<void> {
  if (targetUser.id === actor.id) {
    throw new Error('You cannot ban or unban your own account.');
  }
  const db = getFirestoreDb();
  const path = `profiles/${targetUser.id}`;
  const cleanReason = banned ? (reason ?? '').trim().slice(0, 240) || 'Policy violation' : null;
  try {
    await updateDoc(doc(db, 'profiles', targetUser.id), {
      banned,
      bannedReason: cleanReason,
      bannedAt: banned ? serverTimestamp() : null,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeModerationLog({
    actor,
    actorRole,
    action: banned ? 'ban_user' : 'unban_user',
    targetUserId: targetUser.id,
    targetUsername: targetUser.username,
    details: banned
      ? `Banned ${targetUser.username}: ${cleanReason}`
      : `Lifted platform ban for ${targetUser.username}`,
  });
}

export async function adminResetUserProfile(
  actor: Profile,
  targetUser: Profile,
  options: { clearBio?: boolean; clearAvatar?: boolean; randomizeUsername?: boolean },
): Promise<{ username?: string }> {
  const db = getFirestoreDb();
  const path = `profiles/${targetUser.id}`;
  const payload: Record<string, unknown> = {};
  const changes: string[] = [];
  let nextUsername: string | undefined;

  if (options.clearBio) {
    payload.bio = '';
    changes.push('cleared bio');
  }
  if (options.clearAvatar) {
    payload.avatarUrl = null;
    changes.push('cleared avatar');
  }
  if (options.randomizeUsername) {
    nextUsername = generateUsername();
    const nextHistory: UsernameHistoryEntry[] = [
      { username: targetUser.username, changedAt: new Date().toISOString() },
      ...(targetUser.usernameHistory ?? []),
    ].slice(0, 20);
    payload.username = nextUsername;
    payload.lastUsernameChangeAt = serverTimestamp();
    payload.usernameHistory = nextHistory;
    changes.push(`renamed to ${nextUsername}`);
  }

  if (changes.length === 0) return {};

  try {
    await updateDoc(doc(db, 'profiles', targetUser.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeModerationLog({
    actor,
    actorRole: 'admin',
    action: 'reset_profile',
    targetUserId: targetUser.id,
    targetUsername: nextUsername ?? targetUser.username,
    details: `Reset profile for ${targetUser.username} (${changes.join(', ')})`,
  });

  return { username: nextUsername };
}

export async function adminResetRateLimit(actor: Profile, targetUser: Profile): Promise<void> {
  const db = getFirestoreDb();
  const path = `rateLimits/${targetUser.id}`;
  try {
    await deleteDoc(doc(db, 'rateLimits', targetUser.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeModerationLog({
    actor,
    actorRole: 'admin',
    action: 'reset_ratelimit',
    targetUserId: targetUser.id,
    targetUsername: targetUser.username,
    details: `Cleared active spam-rate cooldown for ${targetUser.username}`,
  });
}

export async function adminDeleteUser(
  actor: Profile,
  targetUser: Profile,
  reason?: string,
): Promise<void> {
  if (targetUser.id === actor.id) {
    throw new Error('You cannot delete your own account from the admin panel.');
  }

  const db = getFirestoreDb();
  const cleanReason = (reason ?? '').trim().slice(0, 240) || 'Removed by platform administrator';

  // 1. Clean up all joined chats, memberships, typing states, readReceipts & memberCount
  const myChatsSnap = await getDocs(collection(db, 'profiles', targetUser.id, 'myChats')).catch(
    () => null,
  );

  if (myChatsSnap) {
    for (const chatLink of myChatsSnap.docs) {
      const chatId = chatLink.id;
      try {
        const chatSnap = await getDoc(doc(db, 'chats', chatId));
        if (chatSnap.exists()) {
          const memberSnap = await getDoc(doc(db, 'chats', chatId, 'members', targetUser.id));
          if (memberSnap.exists()) {
            const currentCount =
              typeof chatSnap.data().memberCount === 'number' ? chatSnap.data().memberCount : 1;
            const batch = writeBatch(db);
            batch.delete(doc(db, 'chats', chatId, 'members', targetUser.id));
            batch.update(doc(db, 'chats', chatId), {
              memberCount: Math.max(0, currentCount - 1),
            });
            await batch.commit();
          }
        }
        await Promise.allSettled([
          deleteDoc(doc(db, 'chats', chatId, 'typing', targetUser.id)),
          deleteDoc(doc(db, 'chats', chatId, 'readReceipts', targetUser.id)),
        ]);
      } catch {
        // Continue cleanup across remaining chats
      }
      await deleteDoc(chatLink.ref).catch(() => undefined);
    }
  }

  // 2. Clean up private subcollections under user profile
  const [blocksSnap, nicknamesSnap, favoritesSnap] = await Promise.all([
    getDocs(collection(db, 'profiles', targetUser.id, 'blocks')).catch(() => null),
    getDocs(collection(db, 'profiles', targetUser.id, 'nicknames')).catch(() => null),
    getDocs(collection(db, 'profiles', targetUser.id, 'favorites')).catch(() => null),
  ]);

  const subDocs = [
    ...(blocksSnap ? blocksSnap.docs : []),
    ...(nicknamesSnap ? nicknamesSnap.docs : []),
    ...(favoritesSnap ? favoritesSnap.docs : []),
  ];
  for (let i = 0; i < subDocs.length; i += 400) {
    const batch = writeBatch(db);
    for (const d of subDocs.slice(i, i + 400)) {
      batch.delete(d.ref);
    }
    await batch.commit().catch(() => undefined);
  }

  // 3. Remove rate limits, activity telemetry, staff roles
  await Promise.allSettled([
    deleteDoc(doc(db, 'rateLimits', targetUser.id)),
    deleteDoc(doc(db, 'userActivity', targetUser.id)),
    deleteDoc(doc(db, 'moderators', targetUser.id)),
    deleteDoc(doc(db, 'admins', targetUser.id)),
  ]);

  // 4. Delete profile document
  try {
    await deleteDoc(doc(db, 'profiles', targetUser.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `profiles/${targetUser.id}`);
  }

  // 5. Write tombstone so deleted UID cannot silently recreate a profile
  try {
    await setDoc(doc(db, 'deletedUsers', targetUser.id), {
      uid: targetUser.id,
      username: targetUser.username,
      reason: cleanReason,
      deletedBy: actor.id,
      deletedByUsername: actor.username,
      deletedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `deletedUsers/${targetUser.id}`);
  }

  await writeModerationLog({
    actor,
    actorRole: 'admin',
    action: 'delete_user',
    targetUserId: targetUser.id,
    targetUsername: targetUser.username,
    details: `Permanently removed ${targetUser.username} from platform (${cleanReason})`,
  });
}

export async function adminRestoreDeletedUser(
  actor: Profile,
  record: DeletedUserRecord,
): Promise<void> {
  const db = getFirestoreDb();
  const path = `deletedUsers/${record.uid}`;
  try {
    await deleteDoc(doc(db, 'deletedUsers', record.uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeModerationLog({
    actor,
    actorRole: 'admin',
    action: 'restore_user',
    targetUserId: record.uid,
    targetUsername: record.username,
    details: `Cleared removal lock for ${record.username} (${record.uid})`,
  });
}

export async function adminAddOrUpdateModerator(
  actor: Profile,
  targetUser: Profile,
  permissions: {
    canBan: boolean;
    canManageReports: boolean;
    canManageRooms: boolean;
    note?: string;
  },
  isUpdate = false,
): Promise<void> {
  const db = getFirestoreDb();
  const path = `moderators/${targetUser.id}`;
  const cleanNote = (permissions.note ?? '').trim().slice(0, 200) || null;

  try {
    if (isUpdate) {
      await updateDoc(doc(db, 'moderators', targetUser.id), {
        username: targetUser.username,
        color: targetUser.color,
        canBan: permissions.canBan,
        canManageReports: permissions.canManageReports,
        canManageRooms: permissions.canManageRooms,
        note: cleanNote,
      });
    } else {
      await setDoc(doc(db, 'moderators', targetUser.id), {
        uid: targetUser.id,
        username: targetUser.username,
        color: targetUser.color,
        canBan: permissions.canBan,
        canManageReports: permissions.canManageReports,
        canManageRooms: permissions.canManageRooms,
        note: cleanNote,
        addedBy: actor.id,
        addedByUsername: actor.username,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }

  const permsSummary =
    [
      permissions.canBan ? 'Ban users' : null,
      permissions.canManageReports ? 'Triage reports' : null,
      permissions.canManageRooms ? 'Manage rooms' : null,
    ]
      .filter(Boolean)
      .join(', ') || 'Read-only tracking';

  await writeModerationLog({
    actor,
    actorRole: 'admin',
    action: isUpdate ? 'update_moderator' : 'add_moderator',
    targetUserId: targetUser.id,
    targetUsername: targetUser.username,
    details: `${isUpdate ? 'Updated' : 'Assigned'} moderator ${targetUser.username} [${permsSummary}]`,
  });
}

export async function adminRemoveModerator(actor: Profile, targetUser: { uid: string; username: string }): Promise<void> {
  const db = getFirestoreDb();
  const path = `moderators/${targetUser.uid}`;
  try {
    await deleteDoc(doc(db, 'moderators', targetUser.uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeModerationLog({
    actor,
    actorRole: 'admin',
    action: 'remove_moderator',
    targetUserId: targetUser.uid,
    targetUsername: targetUser.username,
    details: `Revoked moderator access for ${targetUser.username}`,
  });
}

export async function adminAddSuperAdmin(
  actor: Profile,
  targetUser: Profile,
  note?: string,
): Promise<void> {
  const db = getFirestoreDb();
  const path = `admins/${targetUser.id}`;
  const cleanNote = (note ?? '').trim().slice(0, 200) || null;
  try {
    await setDoc(doc(db, 'admins', targetUser.id), {
      uid: targetUser.id,
      username: targetUser.username,
      color: targetUser.color,
      addedBy: actor.id,
      addedByUsername: actor.username,
      note: cleanNote,
      createdAt: serverTimestamp(),
    });
    // Clean up moderator doc if promoting from moderator
    await deleteDoc(doc(db, 'moderators', targetUser.id)).catch(() => undefined);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await writeModerationLog({
    actor,
    actorRole: 'admin',
    action: 'add_admin',
    targetUserId: targetUser.id,
    targetUsername: targetUser.username,
    details: `Granted Super Admin privileges to ${targetUser.username}`,
  });
}

export async function adminRemoveSuperAdmin(
  actor: Profile,
  targetUser: { uid: string; username: string },
): Promise<void> {
  if (targetUser.uid === actor.id) {
    throw new Error('You cannot revoke your own admin role.');
  }
  const db = getFirestoreDb();
  const path = `admins/${targetUser.uid}`;
  try {
    await deleteDoc(doc(db, 'admins', targetUser.uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeModerationLog({
    actor,
    actorRole: 'admin',
    action: 'remove_admin',
    targetUserId: targetUser.uid,
    targetUsername: targetUser.username,
    details: `Revoked Super Admin privileges for ${targetUser.username}`,
  });
}

export async function adminResolveReport(
  actor: Profile,
  actorRole: 'admin' | 'moderator',
  report: ReportEntry,
  status: 'resolved' | 'dismissed',
  note?: string,
): Promise<void> {
  const db = getFirestoreDb();
  const path = `reports/${report.id}`;
  const cleanNote = (note ?? '').trim().slice(0, 300) || null;
  try {
    await updateDoc(doc(db, 'reports', report.id), {
      status,
      resolvedBy: actor.id,
      resolvedByUsername: actor.username,
      resolutionNote: cleanNote,
      resolvedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeModerationLog({
    actor,
    actorRole,
    action: status === 'resolved' ? 'resolve_report' : 'dismiss_report',
    targetUserId: report.reportedUserId,
    targetChatId: report.chatId,
    details: `${status === 'resolved' ? 'Resolved' : 'Dismissed'} report ${report.id.slice(0, 8)}${cleanNote ? `: ${cleanNote}` : ''}`,
  });
}

export async function adminDeleteReport(actor: Profile, reportId: string): Promise<void> {
  const db = getFirestoreDb();
  const path = `reports/${reportId}`;
  try {
    await deleteDoc(doc(db, 'reports', reportId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeModerationLog({
    actor,
    actorRole: 'admin',
    action: 'dismiss_report',
    details: `Deleted report record ${reportId.slice(0, 8)}`,
  });
}

export async function adminFetchRoomMembers(chatId: string): Promise<Profile[]> {
  return fetchChatMembers(chatId);
}

export async function adminDeleteGroupRoom(
  actor: Profile,
  actorRole: 'admin' | 'moderator',
  room: AdminChatRoomSummary,
): Promise<void> {
  if (room.type !== 'group') {
    throw new Error('Only group rooms can be deleted by moderators.');
  }
  const db = getFirestoreDb();

  const [membersSnap, typingSnap, reactionsSnap, receiptsSnap, requestsSnap, messagesSnap] =
    await Promise.all([
      getDocs(collection(db, 'chats', room.id, 'members')).catch(() => null),
      getDocs(collection(db, 'chats', room.id, 'typing')).catch(() => null),
      getDocs(collection(db, 'chats', room.id, 'reactions')).catch(() => null),
      getDocs(collection(db, 'chats', room.id, 'readReceipts')).catch(() => null),
      getDocs(collection(db, 'chats', room.id, 'joinRequests')).catch(() => null),
      getDocs(collection(db, 'chats', room.id, 'messages')).catch(() => null),
    ]);

  // Remove room link from every member's myChats
  if (membersSnap) {
    for (const memberDoc of membersSnap.docs) {
      await deleteDoc(doc(db, 'profiles', memberDoc.id, 'myChats', room.id)).catch(() => undefined);
    }
  }

  const subDocs = [
    ...(typingSnap ? typingSnap.docs : []),
    ...(reactionsSnap ? reactionsSnap.docs : []),
    ...(receiptsSnap ? receiptsSnap.docs : []),
    ...(requestsSnap ? requestsSnap.docs : []),
    ...(messagesSnap ? messagesSnap.docs : []),
    ...(membersSnap ? membersSnap.docs : []),
  ];

  for (let i = 0; i < subDocs.length; i += 400) {
    const batch = writeBatch(db);
    for (const d of subDocs.slice(i, i + 400)) {
      batch.delete(d.ref);
    }
    await batch.commit().catch(() => undefined);
  }

  try {
    await deleteDoc(doc(db, 'chats', room.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `chats/${room.id}`);
  }

  await writeModerationLog({
    actor,
    actorRole,
    action: 'delete_room',
    targetChatId: room.id,
    details: `Deleted group room "${room.name ?? room.id}" (${room.memberCount} members)`,
  });
}

