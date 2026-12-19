import React, { lazy, Suspense, useState, useEffect, useMemo, useRef, useCallback } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  Camera,
  Search,
  Sparkles,
  FolderArchive,
  Plus,
  BookOpen,
  Image as ImageIcon,
  Flame,
  ChevronLeft,
  ChevronRight,
  ScanSearch,
  Trash2,
  X,
  Pencil,
  Smartphone,
  Download,
  Settings,
  Mic,
  Send,
  User,
  WifiOff,
  CloudUpload,
  ListChecks,
  FileImage,
  ChevronDown,
  Dices,
  QrCode,
  Maximize,
  Tag,
  MoreHorizontal,
  RotateCcw,
  LayoutGrid,
  Grid3x3,
  ArrowUp,
  Pin,
  Clock,
} from "lucide-react";
import { CategoryItem, FilterStatus, PhotoRecord, PoseItem, SectionType } from "./types";
import { INITIAL_DATA_KYYEU, INITIAL_DATA_CANHAN } from "./data/posesData";
import { getAllPhotos, getPhotoCounts, deletePhotosForPoses, getPhotosForPose, deletePhoto, hasPendingLocalPhotos, updateLocalPhotoMetadata } from "./utils/db";
import { Header } from "./components/Header";
import { CategoryImageCard } from "./components/CategoryImageCard";
import { GalleryImageCard } from "./components/GalleryImageCard";
import { OfflineImage } from "./components/OfflineImage";
import { PwaUpdateBanner } from "./components/PwaUpdateBanner";
const PoseModal = lazy(() => import("./components/PoseModal").then((module) => ({ default: module.PoseModal })));
const AIPoseAdvisorModal = lazy(() => import("./components/AIPoseAdvisorModal").then((module) => ({ default: module.AIPoseAdvisorModal })));
const BackupModal = lazy(() => import("./components/BackupModal").then((module) => ({ default: module.BackupModal })));
const AddCustomPoseModal = lazy(() => import("./components/AddCustomPoseModal").then((module) => ({ default: module.AddCustomPoseModal })));
const EditCoverModal = lazy(() => import("./components/EditCoverModal").then((module) => ({ default: module.EditCoverModal })));
const InstallGuideModal = lazy(() => import("./components/InstallGuideModal").then((module) => ({ default: module.InstallGuideModal })));
const PersonalModal = lazy(() => import("./components/PersonalModal").then((module) => ({ default: module.PersonalModal })));
const CategoryDeleteConfirmModal = lazy(() => import("./components/CategoryDeleteConfirmModal").then((module) => ({ default: module.CategoryDeleteConfirmModal })));
const CategoryShareQrModal = lazy(() => import("./components/CategoryShareQrModal").then((module) => ({ default: module.CategoryShareQrModal })));
const HomeLibraryTools = lazy(() => import("./components/HomeLibraryTools").then((module) => ({ default: module.HomeLibraryTools })));
import { InspirationBar } from "./components/InspirationBar";
import { AddIdeaCard } from "./components/AddIdeaCard";
const AIIdeaAssistantSection = lazy(() => import("./components/AIIdeaAssistantSection").then((module) => ({ default: module.AIIdeaAssistantSection })));
import { exportSingleFileHtml } from "./utils/exportImport";
import { getUserRecordsByType, performFullSync, syncRecord, syncSavedPose, purgeLocalRecordsForTopic } from "./services/syncService";
import { deleteCategoryFromCloud, getDeletedCategoryKeys, previewCategoryDeletion, renameLibraryItem, republishLibraryCategories, type CategoryDeletionPreview } from "./services/categoryAdminService";
import { getAdminToken, verifyAdminSession } from "./utils/adminAuth";
import { motion, type Variants } from "framer-motion";
import { filterRecentPoseViews, RECENT_POSE_VIEW_TTL_MS, type RecentPoseView } from "./utils/recentPoseViews";
import { saveImageToDevice } from "./services/platformService";
import { categoryGalleryKey, UNCATEGORIZED_CATEGORY_ID, UNCATEGORIZED_CATEGORY_LABEL } from "./utils/categoryGallery";
import { serverUrl } from "./services/apiUrl";
import { getOrCreateCategoryShareToken } from "./services/categoryShareService";
import { SectionCoverActionsMenu } from "./components/SectionCoverActionsMenu";
import { googleLensSearchUrl } from "./utils/googleLens";
import { isSeedPhotoUrl, withoutSeedCategoryCover, withoutSeedGalleryPhotos } from "./utils/seedGalleryPhotos";
import { safeGetLocalStorage, safeRemoveLocalStorage, safeSetLocalStorage, STORAGE_QUOTA_WARNING_EVENT } from "./utils/safeStorage";
import { matchesVietnameseQuery, normalizeVietnamese } from "./utils/vietnameseSearch";
import {
  getStableGalleryItemKey,
} from "./utils/shotlistStorage";
import {
  createShotlistSession,
  deleteShotlistSession,
  getActiveSessionId,
  getShotlistSessions,
  mergeCloudShotlistSessions,
  resetSessionCaptured,
  setActiveSessionId,
  setSessionShareToken,
  toggleSessionCapturedItem,
  toggleSessionShotlistItem,
  type ShotlistSession,
} from "./services/shotlistSessionService";
import { getCurrentUser } from "./utils/userAuth";
import { QRCodeSVG } from "qrcode.react";
import { GalleryLightbox, type GalleryViewerItem } from "./components/GalleryLightbox";
import { ALL_POSE_TAGS, matchesSelectedTags, normalizeCuePrompt, normalizePoseTags } from "./utils/poseTags";
import { collectPinnedCategoriesOfflineTargets, collectUntaggedLibraryPhotos, mergeBatchTags, type LibraryLocalPhotoLike } from "./utils/batchHelpers";
import {
  makeCategoryPriorityKey,
  readPinnedCategories,
  readRecentCategories,
  recordCategoryVisit,
  sortCategoriesByPriority,
  togglePinnedCategory,
} from "./utils/categoryPriority";
import { useCategoryGallery } from "./hooks/useCategoryGallery";
import { runFastBatchAutoTagQueue, type AutoTagQueueProgress } from "./services/autoTagService";
const ShotlistShareView = lazy(() => import("./components/ShotlistShareView").then((module) => ({ default: module.ShotlistShareView })));

type CoverSectionKey = "kyyeu" | "canhan";
type CoverImageSyncData =
  | { kind: "section"; sectionKey: CoverSectionKey; imageUrl: string }
  | { kind: "category" | "pose"; sectionKey: CoverSectionKey; targetId: string; imageUrl: string };

const COVER_IMAGE_RECORD_PREFIX = "cover_image:";
const RECENT_VIEW_KEY = "posing_recent_pose_views_v1";
const HOME_SCROLL_HINT_KEY = "posing_home_scroll_hint_seen_v1";
const LIBRARY_RENAMES_KEY = "posing_library_renames_v1";
const GRID_COLS_STORAGE_KEY = "posing_grid_cols_v1";
const DEAD_UNSPLASH_SECTION_COVER_PATTERN = /images\.unsplash\.com\/photo-(1523050854058|1534528741775)/;

function isUsableCoverUrl(url: string | undefined): url is string {
  return Boolean(url && !DEAD_UNSPLASH_SECTION_COVER_PATTERN.test(url) && !isSeedPhotoUrl(url));
}

function getCategoryFirstImageUrl(category: CategoryItem): string {
  for (const image of category.images || []) {
    if (image.imageUrl) return image.imageUrl;
    if (image.photoId) return serverUrl(`/api/cloud/photo/${encodeURIComponent(image.photoId)}/image`);
  }
  return "";
}

type LibraryRename = { id: string; kind: "libraryRename"; targetKind: "section" | "category" | "pose"; section: "kyyeu" | "canhan"; categoryId?: string; poseId?: string; label: string };

interface CategoryDeleteCandidate {
  section: "kyyeu" | "canhan";
  category: CategoryItem;
  categoryIndex: number;
  poseKeys: string[];
  preview: CategoryDeletionPreview;
  localPhotoCount: number;
}

interface RecompressReport {
  dryRun: boolean;
  scanned: number;
  recompressed: number;
  skipped: number;
  failed: number;
  originalBytes: number;
  compressedBytes: number;
  savedBytes: number;
  items: Array<{ id: string; originalBytes: number; compressedBytes: number; status: string; mime?: string; width?: number; height?: number; dataUrlLength?: number; hadWhitespace?: boolean }>;
}

function recompressStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    "would-recompress": "Đủ điều kiện nén",
    recompressed: "Đã nén",
    "under-20-percent-savings": "Bỏ qua: tiết kiệm dưới 20%",
    "changed-during-processing": "Bỏ qua: dữ liệu vừa thay đổi",
    "invalid-data-url-prefix": "Lỗi: prefix dataUrl không hợp lệ",
    "missing-data-url": "Lỗi: thiếu dataUrl",
    "invalid-base64": "Lỗi: base64 không hợp lệ",
  };
  return labels[status] || status;
}

function filterDeletedCategories(section: "kyyeu" | "canhan", categories: CategoryItem[]): CategoryItem[] {
  const deleted = getDeletedCategoryKeys();
  return categories.filter((category) => category.id === UNCATEGORIZED_CATEGORY_ID || !deleted.has(`${section}:${category.id}`));
}

function ensureUncategorizedCategory(section: "kyyeu" | "canhan", categories: CategoryItem[]): CategoryItem[] {
  const fallback = (section === "kyyeu" ? INITIAL_DATA_KYYEU : INITIAL_DATA_CANHAN)
    .find((category) => category.id === UNCATEGORIZED_CATEGORY_ID);
  if (!fallback) return categories;
  const existing = categories.find((category) => category.id === UNCATEGORIZED_CATEGORY_ID);
  const fixedCategory = existing
    ? { ...fallback, label: UNCATEGORIZED_CATEGORY_LABEL, images: existing.images || fallback.images }
    : fallback;
  return [...categories.filter((category) => category.id !== UNCATEGORIZED_CATEGORY_ID), fixedCategory];
}

function safeParseLocalStorageJson<T>(key: string, fallback: T): T {
  const raw = safeGetLocalStorage(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function readRecentPoseViews(): RecentPoseView[] {
  const parsed = safeParseLocalStorageJson<unknown>(RECENT_VIEW_KEY, []);
  return filterRecentPoseViews(parsed);
}

function readLibraryRenames(): LibraryRename[] {
  const values = safeParseLocalStorageJson<unknown>(LIBRARY_RENAMES_KEY, []);
  return Array.isArray(values) ? values.filter((item) => item?.kind === "libraryRename" && typeof item.label === "string") : [];
}

function applyCategoryRenames(categories: CategoryItem[], section: "kyyeu" | "canhan", renames: LibraryRename[]): CategoryItem[] {
  const parsedDeletedPoseKeys = safeParseLocalStorageJson<unknown>("posing_deleted_pose_keys", []);
  const deletedPoseKeys = Array.isArray(parsedDeletedPoseKeys)
    ? parsedDeletedPoseKeys.filter((item): item is string => typeof item === "string")
    : [];
  const deleted = new Set(deletedPoseKeys);
  return categories.map((category) => {
    const categoryRename = category.id === UNCATEGORIZED_CATEGORY_ID ? undefined :
      renames.find((item) => item.targetKind === "category" && item.section === section && item.categoryId === category.id);
    const cleanedCategory = withoutSeedCategoryCover({
      ...category,
      label: categoryRename?.label || category.label,
      images: withoutSeedGalleryPhotos(category.images),
      poses: category.poses.filter((pose) => !deleted.has(pose.id)).map((pose) => {
        const cleanedPose = isSeedPhotoUrl(pose.coverImage) ? { ...pose, coverImage: undefined } : pose;
        const poseRename = renames.find((item) => item.targetKind === "pose" && item.section === section && item.categoryId === category.id && item.poseId === pose.id);
        return poseRename ? { ...cleanedPose, title: poseRename.label } : cleanedPose;
      }),
    });
    return cleanedCategory;
  });
}

function coverImageRecordId(data: CoverImageSyncData): string {
  const target = "targetId" in data ? `:${encodeURIComponent(data.targetId)}` : "";
  return `${COVER_IMAGE_RECORD_PREFIX}${data.kind}:${data.sectionKey}${target}`;
}

async function syncCoverImage(data: CoverImageSyncData): Promise<void> {
  await syncRecord("setting", coverImageRecordId(data), data);
}

const homeCardVariants: Variants = {
  hidden: { opacity: 0, y: 36, scale: 0.98 },
  visible: (custom: number = 0) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      duration: 0.58,
      delay: custom * 0.08,
      ease: [0.22, 1, 0.36, 1],
    },
  }),
};

export default function App() {
  const publicShotlistToken =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("shotlist")?.trim() || ""
      : "";
  if (publicShotlistToken) {
    return (
      <Suspense fallback={null}>
        <ShotlistShareView token={publicShotlistToken} />
      </Suspense>
    );
  }
  return <MainApp />;
}

function MainApp() {
  // Navigation
  const [currentSection, setCurrentSection] = useState<SectionType>("home");
  const currentSectionRef = useRef(currentSection);
  currentSectionRef.current = currentSection;

  // Section Cover Photos (Home Screen Cards)
  const [kyyeuCover, setKyyeuCover] = useState<string>(() => {
    const saved = safeGetLocalStorage("cover-section-kyyeu") || "";
    return isUsableCoverUrl(saved) ? saved : "";
  });

  const [canhanCover, setCanhanCover] = useState<string>(() => {
    const saved = safeGetLocalStorage("cover-section-canhan") || "";
    return isUsableCoverUrl(saved) ? saved : "";
  });
  const [isInitialCloudSyncing, setIsInitialCloudSyncing] = useState(true);
  const [isWakingServer, setIsWakingServer] = useState(false);

  // Category data with localStorage persistence (Filter out male category)
  const [kyyeuData, setKyyeuData] = useState<CategoryItem[]>(() => {
    const renames = readLibraryRenames();
    const saved = safeGetLocalStorage("kyyeu-data-v1");
    if (saved) {
      try {
        const parsed: CategoryItem[] = JSON.parse(saved);
        // Exclude any male categories ("Đơn Nam" / "kyyeu-nam")
        const filtered = parsed.filter(
          (c) => c.id !== "kyyeu-nam" && !c.label.toLowerCase().includes("đơn nam")
        );
        return applyCategoryRenames(ensureUncategorizedCategory("kyyeu", filterDeletedCategories("kyyeu", filtered)), "kyyeu", renames);
      } catch (e) {
        console.error(e);
      }
    }
    return applyCategoryRenames(ensureUncategorizedCategory("kyyeu", filterDeletedCategories("kyyeu", INITIAL_DATA_KYYEU)), "kyyeu", renames);
  });

  const [canhanData, setCanhanData] = useState<CategoryItem[]>(() => {
    const renames = readLibraryRenames();
    const saved = safeGetLocalStorage("canhan-data-v1");
    if (saved) {
      try {
        return applyCategoryRenames(ensureUncategorizedCategory("canhan", filterDeletedCategories("canhan", JSON.parse(saved))), "canhan", renames);
      } catch (e) {
        console.error(e);
      }
    }
    return applyCategoryRenames(ensureUncategorizedCategory("canhan", filterDeletedCategories("canhan", INITIAL_DATA_CANHAN)), "canhan", renames);
  });
  const [sectionNames, setSectionNames] = useState<{ kyyeu: string; canhan: string }>(() => {
    const renames = readLibraryRenames();
    return {
      kyyeu: renames.find((item) => item.targetKind === "section" && item.section === "kyyeu")?.label || "Kỷ Yếu",
      canhan: renames.find((item) => item.targetKind === "section" && item.section === "canhan")?.label || "Concept & Bối Cảnh",
    };
  });

  // Active category index within section
  const [activeKyyeuCatIdx, setActiveKyyeuCatIdx] = useState(0);
  const [activeCanhanCatIdx, setActiveCanhanCatIdx] = useState(0);
  const [isCategoryDetailOpen, setIsCategoryDetailOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);
  const isOnline = !isOffline;
  const [storageQuotaWarning, setStorageQuotaWarning] = useState(false);

  // Search query & filter status
  const [searchQuery, setSearchQuery] = useState("");
  const [recentPoseViews, setRecentPoseViews] = useState<RecentPoseView[]>(readRecentPoseViews);
  const [pinnedCategoryKeys, setPinnedCategoryKeys] = useState<string[]>(readPinnedCategories);
  const [recentCategoryMap, setRecentCategoryMap] = useState<Record<string, number>>(readRecentCategories);
  const [showHomeScrollHint, setShowHomeScrollHint] = useState(() => safeGetLocalStorage(HOME_SCROLL_HINT_KEY) !== "true");
  const [filterStatus, setFilterStatus] = useState<FilterStatus>("all");

  // Photo counts map from IndexedDB
  const [photoCounts, setPhotoCounts] = useState<Record<string, number>>({});
  const [galleryLightboxIndex, setGalleryLightboxIndex] = useState<number | null>(null);
  const [gallerySlideDirection, setGallerySlideDirection] = useState(1);
  const [isCueCardOpen, setIsCueCardOpen] = useState(false);
  const [showInspirationDrawer, setShowInspirationDrawer] = useState(false);
  const [shotlistSessions, setShotlistSessions] = useState<ShotlistSession[]>(() => getShotlistSessions());
  const [activeShotlistSessionId, setActiveShotlistSessionId] = useState<string>(() => getActiveSessionId());
  const activeShotlistSession = useMemo(
    () => shotlistSessions.find((s) => s.id === activeShotlistSessionId) || shotlistSessions[0],
    [shotlistSessions, activeShotlistSessionId],
  );
  const shotlistKeys = useMemo(
    () => new Set(activeShotlistSession?.itemKeys || []),
    [activeShotlistSession],
  );
  const capturedKeys = useMemo(
    () => new Set(activeShotlistSession?.capturedKeys || []),
    [activeShotlistSession],
  );
  const [shotlistQrModal, setShotlistQrModal] = useState<{
    name: string;
    shootDate?: string;
    shareUrl: string;
    photoCount: number;
  } | null>(null);
  const [isCreatingShotlistQr, setIsCreatingShotlistQr] = useState(false);
  const [galleryFilter, setGalleryFilter] = useState<"all" | "shotlist" | "uncaptured" | "captured">("all");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [showTagFilterBar, setShowTagFilterBar] = useState(false);
  const [showShotlistActionsMenu, setShowShotlistActionsMenu] = useState(false);
  const [gridCols, setGridCols] = useState<2 | 3>(() =>
    safeGetLocalStorage(GRID_COLS_STORAGE_KEY) === "3" ? 3 : 2,
  );
  const [showScrollQuickActions, setShowScrollQuickActions] = useState(false);
  const [cloudPhotoMetadataMap, setCloudPhotoMetadataMap] = useState<
    Record<string, { tags: string[]; cuePrompt: string }>
  >({});
  const [isDownloadingPinnedOffline, setIsDownloadingPinnedOffline] = useState(false);
  const [pinnedOfflineProgress, setPinnedOfflineProgress] = useState<{ done: number; total: number } | null>(null);
  const [pinnedOfflineResult, setPinnedOfflineResult] = useState<{
    downloaded: number;
    failed: number;
    aborted: boolean;
  } | null>(null);
  const [isBatchTagMode, setIsBatchTagMode] = useState(false);
  const [batchSelectedKeys, setBatchSelectedKeys] = useState<Set<string>>(() => new Set());
  const [batchTagsToAdd, setBatchTagsToAdd] = useState<string[]>([]);
  const [isApplyingBatchTags, setIsApplyingBatchTags] = useState(false);
  const [batchTagNotice, setBatchTagNotice] = useState<{ text: string; isWarning?: boolean } | null>(null);
  const [isAutoTaggingCategory, setIsAutoTaggingCategory] = useState(false);
  const [autoTagProgress, setAutoTagProgress] = useState<AutoTagQueueProgress | null>(null);
  const [autoTagNotice, setAutoTagNotice] = useState<{ text: string; isWarning?: boolean } | null>(null);
  const [localPhotoMetas, setLocalPhotoMetas] = useState<LibraryLocalPhotoLike[]>([]);
  const [isAutoTaggingLibrary, setIsAutoTaggingLibrary] = useState(false);
  const [libraryAutoTagProgress, setLibraryAutoTagProgress] = useState<AutoTagQueueProgress | null>(null);
  const [libraryAutoTagNotice, setLibraryAutoTagNotice] = useState<{ text: string; isWarning?: boolean } | null>(null);
  const [backgroundAutoTagToast, setBackgroundAutoTagToast] = useState<{ done: number; total: number } | null>(null);
  const autoTagAbortRef = useRef<AbortController | null>(null);
  const autoTagNoticeTimerRef = useRef<number | null>(null);
  const libraryAutoTagAbortRef = useRef<AbortController | null>(null);
  const libraryAutoTagNoticeTimerRef = useRef<number | null>(null);
  const [coverToast, setCoverToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const coverToastTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const pendingLightboxPhotoKeyRef = useRef<string | null>(null);
  const backStackHandlerRef = useRef<() => void>(() => {});
  const deepLinkHandled = useRef(false);
  const lastCloudUpdatedAtRef = useRef<number>(0);
  const lastSyncAttemptRef = useRef<number>(0);

  // Modals state
  const [activePoseModal, setActivePoseModal] = useState<{
    pose: PoseItem;
    categoryName: string;
    poseKey: string;
  } | null>(null);

  const [activeAdvisorModal, setActiveAdvisorModal] = useState<{
    pose: PoseItem | null;
    categoryName: string;
    poseKey?: string;
    initialPhotoUrl?: string;
  } | null>(null);

  const [showBackupModal, setShowBackupModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [categoryDeleteCandidate, setCategoryDeleteCandidate] = useState<CategoryDeleteCandidate | null>(null);
  const [isDeletingCategory, setIsDeletingCategory] = useState(false);
  const [categoryDeleteError, setCategoryDeleteError] = useState("");
  const [qrShareTarget, setQrShareTarget] = useState<{ label: string; shareUrl: string } | null>(null);
  const [isCreatingQr, setIsCreatingQr] = useState(false);
  const [isAdminSessionVerified, setIsAdminSessionVerified] = useState(false);
  const [isRepublishingCategories, setIsRepublishingCategories] = useState(false);
  const [isRecompressingPhotos, setIsRecompressingPhotos] = useState(false);
  const [recompressReport, setRecompressReport] = useState<RecompressReport | null>(null);
  const [showPersonalModal, setShowPersonalModal] = useState(false);
  const [personalModalTab, setPersonalModalTab] = useState<"account" | "ai" | "sync" | "settings">("account");
  const [customModalConfig, setCustomModalConfig] = useState({ isOpen: false });
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [canInstallPwa, setCanInstallPwa] = useState(false);

  useEffect(() => {
    const updateNetworkState = () => setIsOffline(!navigator.onLine);
    const handleQuotaWarning = () => setStorageQuotaWarning(true);
    window.addEventListener("online", updateNetworkState);
    window.addEventListener("offline", updateNetworkState);
    window.addEventListener(STORAGE_QUOTA_WARNING_EVENT, handleQuotaWarning);
    return () => {
      window.removeEventListener("online", updateNetworkState);
      window.removeEventListener("offline", updateNetworkState);
      window.removeEventListener(STORAGE_QUOTA_WARNING_EVENT, handleQuotaWarning);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let checking = false;
    let retryTimer: number | null = null;
    const verifyAdmin = async () => {
      if (checking) return;
      checking = true;
      try {
        const result = await verifyAdminSession();
        if (!active) return;
        if (result === "admin" || result === "denied") {
          setIsAdminSessionVerified(result === "admin");
          if (retryTimer !== null) window.clearTimeout(retryTimer);
          retryTimer = null;
        } else if (retryTimer === null) {
          // Keep the last verified result on transient failures; initial state remains false.
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            void verifyAdmin();
          }, 5_000);
        }
      } finally {
        checking = false;
      }
    };
    const handleAuthChange = () => { void verifyAdmin(); };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void verifyAdmin();
    };
    void verifyAdmin();
    window.addEventListener("auth_state_changed", handleAuthChange);
    document.addEventListener("visibilitychange", handleVisibility);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void verifyAdmin();
    }, 90_000);
    return () => {
      active = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      window.removeEventListener("auth_state_changed", handleAuthChange);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!showHomeScrollHint) return;
    let lastScrollY = window.scrollY;
    const dismissHint = () => {
      safeSetLocalStorage(HOME_SCROLL_HINT_KEY, "true");
      setShowHomeScrollHint(false);
    };
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      const hasScrolledDown = currentScrollY > lastScrollY + 8 && currentScrollY > 12;
      lastScrollY = currentScrollY;
      if (hasScrolledDown) dismissHint();
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    const timeout = window.setTimeout(dismissHint, 7000);
    return () => {
      window.removeEventListener("scroll", handleScroll);
      window.clearTimeout(timeout);
    };
  }, [showHomeScrollHint]);

  useEffect(() => {
    const pruneExpiredViews = () => {
      const views = readRecentPoseViews();
      safeSetLocalStorage(RECENT_VIEW_KEY, JSON.stringify(views));
      setRecentPoseViews((current) => JSON.stringify(current) === JSON.stringify(views) ? current : views);
    };
    pruneExpiredViews();
    const nextExpiry = recentPoseViews.length
      ? Math.min(...recentPoseViews.map((item) => item.viewedAt + RECENT_POSE_VIEW_TTL_MS))
      : null;
    const timer = nextExpiry === null
      ? undefined
      : window.setTimeout(pruneExpiredViews, Math.max(0, nextExpiry - Date.now()));
    const handleVisibility = () => {
      if (document.visibilityState === "visible") pruneExpiredViews();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [recentPoseViews]);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setCanInstallPwa(true);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const handleInstallPwa = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        setDeferredPrompt(null);
        setCanInstallPwa(false);
      }
    }
  };

  // Edit Cover Modal state
  const [activeEditCover, setActiveEditCover] = useState<{
    type: "section" | "category" | "pose";
    sectionKey?: "kyyeu" | "canhan";
    categoryId?: string;
    poseKey?: string;
    title: string;
    subtitle?: string;
    currentImage?: string;
  } | null>(null);

  // Theme preference has two explicit states. Legacy "system" settings are
  // normalized to the current system appearance by main.tsx on startup.
  const [themePreference, setThemePreference] = useState<"light" | "dark">(() => {
    const saved = safeGetLocalStorage("theme");
    return saved === "dark" ? "dark" : "light";
  });
  const darkMode = themePreference === "dark";
  const themeMountedRef = useRef(false);

  // Done tracker trigger for re-rendering
  const [doneVersion, setDoneVersion] = useState(0);

  // Apply the selected theme and briefly animate color changes.
  useEffect(() => {
    const root = document.documentElement;
    let transitionTimer: number | undefined;
    if (themeMountedRef.current) {
      root.classList.add("theme-transition");
      transitionTimer = window.setTimeout(() => root.classList.remove("theme-transition"), 280);
    }
    root.classList.toggle("dark", darkMode);
    root.style.colorScheme = darkMode ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", darkMode ? "#09090b" : "#faf9f6");
    themeMountedRef.current = true;
    return () => {
      if (transitionTimer !== undefined) window.clearTimeout(transitionTimer);
    };
  }, [darkMode]);

  const handleThemePreferenceChange = (preference: "light" | "dark") => {
    safeSetLocalStorage("theme", preference);
    setThemePreference(preference);
  };

  const handleCycleTheme = () => {
    handleThemePreferenceChange(themePreference === "light" ? "dark" : "light");
  };

  const handleToggleDarkMode = () => {
    handleThemePreferenceChange(darkMode ? "light" : "dark");
  };

  // Persist categories
  useEffect(() => {
    safeSetLocalStorage("kyyeu-data-v1", JSON.stringify(kyyeuData));
  }, [kyyeuData]);

  useEffect(() => {
    safeSetLocalStorage("canhan-data-v1", JSON.stringify(canhanData));
  }, [canhanData]);

  useEffect(() => {
    const applyRemoteRenames = (event: Event) => {
      const detail = (event as CustomEvent<{ renames?: LibraryRename[] }>).detail;
      if (!Array.isArray(detail?.renames)) return;
      const renames = detail.renames;
      safeSetLocalStorage(LIBRARY_RENAMES_KEY, JSON.stringify(renames));
      setKyyeuData((categories) => applyCategoryRenames(categories, "kyyeu", renames));
      setCanhanData((categories) => applyCategoryRenames(categories, "canhan", renames));
      setSectionNames({
        kyyeu: renames.find((item) => item.targetKind === "section" && item.section === "kyyeu")?.label || "Kỷ Yếu",
        canhan: renames.find((item) => item.targetKind === "section" && item.section === "canhan")?.label || "Concept & Bối Cảnh",
      });
    };
    window.addEventListener("cloud_library_renames", applyRemoteRenames);
    return () => window.removeEventListener("cloud_library_renames", applyRemoteRenames);
  }, []);

  const applySyncedCoverImages = () => {
    const records = getUserRecordsByType<CoverImageSyncData>("setting")
      .filter((record) => record.id.startsWith(COVER_IMAGE_RECORD_PREFIX));
    console.info("[Cover Sync] Applying synced cover records:", { count: records.length });
    for (const record of records) {
      if (record.isDeleted) continue;
      const cover = record.data;
      if (!cover || typeof cover.imageUrl !== "string") continue;

      if (cover.kind === "section" && (cover.sectionKey === "kyyeu" || cover.sectionKey === "canhan")) {
        safeSetLocalStorage(`cover-section-${cover.sectionKey}`, cover.imageUrl);
        if (cover.sectionKey === "kyyeu") setKyyeuCover(cover.imageUrl);
        else setCanhanCover(cover.imageUrl);
        continue;
      }

      if ((cover.kind !== "category" && cover.kind !== "pose") ||
        (cover.sectionKey !== "kyyeu" && cover.sectionKey !== "canhan") ||
        typeof cover.targetId !== "string") continue;

      const updateCategories = (categories: CategoryItem[]) => categories.map((category, categoryIndex) => {
        if (cover.kind === "category") {
          return category.id === cover.targetId ? { ...category, coverImage: cover.imageUrl } : category;
        }
        return {
          ...category,
          poses: category.poses.map((pose, poseIndex) => {
            const poseKey = pose.id || `${cover.sectionKey}-${categoryIndex}-${poseIndex}`;
            return poseKey === cover.targetId ? { ...pose, coverImage: cover.imageUrl } : pose;
          }),
        };
      });

      if (cover.sectionKey === "kyyeu") setKyyeuData(updateCategories);
      else setCanhanData(updateCategories);
    }
  };

  // Mirror app screens in browser history so Android back gestures can pop them.
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const historyState = event.state as { posingArtSection?: SectionType } | null;
      setCurrentSection(historyState?.posingArtSection || "home");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (currentSection === "home") return;
    const historyState = window.history.state as { posingArtSection?: SectionType } | null;
    if (historyState?.posingArtSection === currentSection) return;
    window.history.pushState({ posingArtSection: currentSection }, "", window.location.href);
  }, [currentSection]);

  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;

    let isMounted = true;
    let removeListener: (() => void) | undefined;
    void CapacitorApp.addListener("backButton", () => {
      backStackHandlerRef.current();
    }).then((listener) => {
      if (isMounted) {
        removeListener = () => { void listener.remove(); };
      } else {
        void listener.remove();
      }
    }).catch((error) => {
      console.warn("Unable to register Android back button handler:", error);
    });

    return () => {
      isMounted = false;
      removeListener?.();
    };
  }, []);

  // Refresh lightweight local photo metadata cache (for Home untagged library count)
  const refreshLocalPhotoMetas = useCallback(async () => {
    try {
      const photos = await getAllPhotos();
      if (!isMountedRef.current) return;
      setLocalPhotoMetas(
        photos.map((photo) => ({
          id: photo.id,
          poseKey: photo.poseKey,
          cloudId: photo.cloudId,
          tags: photo.tags,
          cuePrompt: photo.cuePrompt,
        })),
      );
    } catch (e) {
      console.error("Error refreshing local photo metadata:", e);
    }
  }, []);

  // Refresh photo counts from IndexedDB
  const refreshPhotoCounts = async () => {
    try {
      const counts = await getPhotoCounts();
      setPhotoCounts(counts);
      void refreshLocalPhotoMetas();
    } catch (e) {
      console.error("Error refreshing photo counts:", e);
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    void refreshPhotoCounts();

    let wakeTimer: number | null = null;
    if (typeof navigator !== "undefined" && navigator.onLine) {
      wakeTimer = window.setTimeout(() => {
        if (isMountedRef.current) setIsWakingServer(true);
      }, 2500);
    }

    // Auto-sync with Cloud Drive:
    // Ensures any device that opens the app gets all photos uploaded by collaborators!
    lastSyncAttemptRef.current = Date.now();
    const initialCloudSync = import("./utils/cloudSync").then(async ({ performCloudSync, getCloudStatus }) => {
      await performCloudSync();
      const status = await getCloudStatus();
      if (status.connected && typeof status.updatedAt === "number") {
        lastCloudUpdatedAtRef.current = Math.max(lastCloudUpdatedAtRef.current, status.updatedAt);
      }
    }).then(() => {
      void refreshPhotoCounts();
    }).catch((error) => {
      console.warn("Initial cloud sync failed:", error);
    });
    void Promise.allSettled([initialCloudSync, performFullSync()]).finally(() => {
      if (wakeTimer !== null) {
        window.clearTimeout(wakeTimer);
        wakeTimer = null;
      }
      if (isMountedRef.current) {
        setIsWakingServer(false);
        setIsInitialCloudSyncing(false);
      }
    });

    const refreshSyncedProgress = () => {
      applySyncedCoverImages();
      const mergedSessions = mergeCloudShotlistSessions();
      setShotlistSessions(mergedSessions);
      setActiveShotlistSessionId(getActiveSessionId());
      setDoneVersion((version) => version + 1);
    };
    const mergeCategoryGalleries = (event: Event) => {
      const galleries = (event as CustomEvent<{ galleries?: Array<{ section?: string; categoryId?: string; images?: CategoryItem["images"] }> }>).detail?.galleries || [];
      const update = (categories: CategoryItem[], section: "kyyeu" | "canhan") => categories.map((category) => {
        const gallery = galleries.find((item) => item.section === section && item.categoryId === category.id);
        return gallery && Array.isArray(gallery.images) ? { ...category, images: withoutSeedGalleryPhotos(gallery.images) } : category;
      });
      setKyyeuData((categories) => update(categories, "kyyeu"));
      setCanhanData((categories) => update(categories, "canhan"));
    };
    const mergeSyncedUserCategories = (event: Event) => {
      const entries = (event as CustomEvent<{ categories?: Array<{ section?: string; category?: CategoryItem }> }>).detail?.categories || [];
      const merge = (categories: CategoryItem[], section: "kyyeu" | "canhan") => {
        const next = [...categories];
        for (const entry of entries) {
          const category = entry.category;
          if (entry.section !== section || !category || typeof category.id !== "string" || typeof category.label !== "string") continue;
          const index = next.findIndex((item) => item.id === category.id);
          if (index >= 0) next[index] = { ...category, images: category.images || next[index].images || [], poses: category.poses || next[index].poses || [] };
          else next.push({ ...category, images: category.images || [], poses: category.poses || [] });
        }
        return next;
      };
      setKyyeuData((categories) => merge(categories, "kyyeu"));
      setCanhanData((categories) => merge(categories, "canhan"));
    };
    const removeDeletedCategories = () => {
      const deleted = getDeletedCategoryKeys();
      setKyyeuData((categories) => ensureUncategorizedCategory("kyyeu", categories.filter((category) => category.id === UNCATEGORIZED_CATEGORY_ID || !deleted.has(`kyyeu:${category.id}`))));
      setCanhanData((categories) => ensureUncategorizedCategory("canhan", categories.filter((category) => category.id === UNCATEGORIZED_CATEGORY_ID || !deleted.has(`canhan:${category.id}`))));
      const parsedDeletedCategories = safeParseLocalStorageJson<unknown>("posing_deleted_categories", []);
      const deletedCategoriesList = Array.isArray(parsedDeletedCategories)
        ? (parsedDeletedCategories as Array<{ poseKeys?: string[] }>)
        : [];
      const removedPoseKeys = new Set(
        deletedCategoriesList.flatMap((category) => Array.isArray(category?.poseKeys) ? category.poseKeys : []),
      );
      const updatedViews = readRecentPoseViews().filter((item) => !removedPoseKeys.has(item.poseKey));
      safeSetLocalStorage(RECENT_VIEW_KEY, JSON.stringify(updatedViews));
      setRecentPoseViews(updatedViews);
      setDoneVersion((version) => version + 1);
    };
    const removeDeletedPoses = (event: Event) => {
      const deletedPoseKeys = (event as CustomEvent<{ deletedPoseKeys?: string[] }>).detail?.deletedPoseKeys || [];
      if (!deletedPoseKeys.length) return;
      const deleted = new Set(deletedPoseKeys);
      setKyyeuData((categories) => categories.map((category) => ({ ...category, poses: category.poses.filter((pose) => !deleted.has(pose.id)) })));
      setCanhanData((categories) => categories.map((category) => ({ ...category, poses: category.poses.filter((pose) => !deleted.has(pose.id)) })));
      deletedPoseKeys.forEach((key) => safeRemoveLocalStorage(`done-${key}`));
      const updatedViews = readRecentPoseViews().filter((item) => !deleted.has(item.poseKey));
      safeSetLocalStorage(RECENT_VIEW_KEY, JSON.stringify(updatedViews));
      setRecentPoseViews(updatedViews);
      setDoneVersion((version) => version + 1);
    };
    const handleBackgroundAutoTagStatus = (event: Event) => {
      const detail = (event as CustomEvent<{ active?: boolean; done?: number; total?: number }>).detail;
      if (!detail?.active || !detail.total) {
        setBackgroundAutoTagToast(null);
      } else {
        setBackgroundAutoTagToast({ done: detail.done || 0, total: detail.total });
      }
    };
    const handleLocalMetadataOrPhotoSaved = () => {
      if (!libraryAutoTagAbortRef.current) {
        void refreshLocalPhotoMetas();
      }
    };
    window.addEventListener("cloud_records_synced", refreshSyncedProgress);
    window.addEventListener("cloud_category_galleries_synced", mergeCategoryGalleries);
    window.addEventListener("cloud_user_categories_synced", mergeSyncedUserCategories);
    window.addEventListener("cloud_categories_synced", removeDeletedCategories);
    window.addEventListener("cloud_poses_synced", removeDeletedPoses);
    window.addEventListener("posing_background_autotag_status", handleBackgroundAutoTagStatus);
    window.addEventListener("posing_photo_metadata_updated", handleLocalMetadataOrPhotoSaved);
    window.addEventListener("cloud_photo_saved", handleLocalMetadataOrPhotoSaved);
    return () => {
      isMountedRef.current = false;
      autoTagAbortRef.current?.abort();
      autoTagAbortRef.current = null;
      if (autoTagNoticeTimerRef.current !== null) {
        window.clearTimeout(autoTagNoticeTimerRef.current);
        autoTagNoticeTimerRef.current = null;
      }
      libraryAutoTagAbortRef.current?.abort();
      libraryAutoTagAbortRef.current = null;
      if (libraryAutoTagNoticeTimerRef.current !== null) {
        window.clearTimeout(libraryAutoTagNoticeTimerRef.current);
        libraryAutoTagNoticeTimerRef.current = null;
      }
      if (wakeTimer !== null) {
        window.clearTimeout(wakeTimer);
        wakeTimer = null;
      }
      if (coverToastTimerRef.current !== null) {
        window.clearTimeout(coverToastTimerRef.current);
        coverToastTimerRef.current = null;
      }
      window.removeEventListener("cloud_records_synced", refreshSyncedProgress);
      window.removeEventListener("cloud_category_galleries_synced", mergeCategoryGalleries);
      window.removeEventListener("cloud_user_categories_synced", mergeSyncedUserCategories);
      window.removeEventListener("cloud_categories_synced", removeDeletedCategories);
      window.removeEventListener("cloud_poses_synced", removeDeletedPoses);
      window.removeEventListener("posing_background_autotag_status", handleBackgroundAutoTagStatus);
      window.removeEventListener("posing_photo_metadata_updated", handleLocalMetadataOrPhotoSaved);
      window.removeEventListener("cloud_photo_saved", handleLocalMetadataOrPhotoSaved);
    };
  }, [refreshLocalPhotoMetas]);

  // Stats calculation
  const stats = useMemo(() => {
    const countImages = (categories: CategoryItem[], section: "kyyeu" | "canhan") => categories.reduce((count, category) =>
      count + (category.images?.filter((image) => !image.photoId).length || 0) + (photoCounts[categoryGalleryKey(section, category.id)] || 0), 0);
    const kyyeuTotal = countImages(kyyeuData, "kyyeu");
    const canhanTotal = countImages(canhanData, "canhan");
    const kyyeuCompleted = 0;
    const canhanCompleted = 0;

    const totalPhotos = Object.values(photoCounts).reduce((a, b) => a + b, 0);

    return {
      kyyeuTotal,
      kyyeuCompleted,
      canhanTotal,
      canhanCompleted,
      totalPoses: kyyeuTotal + canhanTotal,
      totalCompleted: kyyeuCompleted + canhanCompleted,
      totalPhotos,
    };
  }, [kyyeuData, canhanData, photoCounts]);

  const effectiveKyyeuCover = useMemo(() => {
    if (isUsableCoverUrl(kyyeuCover)) return kyyeuCover;
    for (const category of kyyeuData) {
      if (isUsableCoverUrl(category.coverImage)) return category.coverImage;
      const firstUrl = getCategoryFirstImageUrl(category);
      if (firstUrl) return firstUrl;
    }
    return "";
  }, [kyyeuCover, kyyeuData]);

  const effectiveCanhanCover = useMemo(() => {
    if (isUsableCoverUrl(canhanCover)) return canhanCover;
    for (const category of canhanData) {
      if (isUsableCoverUrl(category.coverImage)) return category.coverImage;
      const firstUrl = getCategoryFirstImageUrl(category);
      if (firstUrl) return firstUrl;
    }
    return "";
  }, [canhanCover, canhanData]);

  const handleTogglePinCategory = useCallback((section: "kyyeu" | "canhan", categoryId: string) => {
    setPinnedCategoryKeys(togglePinnedCategory(section, categoryId));
  }, []);

  const pinnedCategoryKeySet = useMemo(() => new Set(pinnedCategoryKeys), [pinnedCategoryKeys]);

  const topRecentCategoryKeySet = useMemo(() => {
    const topKeys = Object.entries(recentCategoryMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([key]) => key);
    return new Set(topKeys);
  }, [recentCategoryMap]);

  const sortedKyyeuCategories = useMemo(
    () => sortCategoriesByPriority("kyyeu", kyyeuData, pinnedCategoryKeys, recentCategoryMap),
    [kyyeuData, pinnedCategoryKeys, recentCategoryMap],
  );

  const sortedCanhanCategories = useMemo(
    () => sortCategoriesByPriority("canhan", canhanData, pinnedCategoryKeys, recentCategoryMap),
    [canhanData, pinnedCategoryKeys, recentCategoryMap],
  );

  const quickAccessCategories = useMemo(() => {
    const items = [
      ...kyyeuData.map((category, originalIdx) => ({
        section: "kyyeu" as const,
        category,
        originalIdx,
        key: makeCategoryPriorityKey("kyyeu", category.id),
      })),
      ...canhanData.map((category, originalIdx) => ({
        section: "canhan" as const,
        category,
        originalIdx,
        key: makeCategoryPriorityKey("canhan", category.id),
      })),
    ]
      .filter(({ key }) => pinnedCategoryKeySet.has(key) || (recentCategoryMap[key] || 0) > 0)
      .map((item) => ({
        ...item,
        isPinned: pinnedCategoryKeySet.has(item.key),
        pinIndex: pinnedCategoryKeys.indexOf(item.key),
        recentTs: recentCategoryMap[item.key] || 0,
      }))
      .sort((a, b) => {
        if (a.isPinned && b.isPinned) return a.pinIndex - b.pinIndex;
        if (a.isPinned) return -1;
        if (b.isPinned) return 1;
        return b.recentTs - a.recentTs;
      })
      .slice(0, 8);
    return items;
  }, [kyyeuData, canhanData, pinnedCategoryKeys, pinnedCategoryKeySet, recentCategoryMap]);

  const pinnedOfflineTargets = useMemo(
    () => collectPinnedCategoriesOfflineTargets(pinnedCategoryKeys, kyyeuData, canhanData),
    [pinnedCategoryKeys, kyyeuData, canhanData],
  );

  useEffect(() => {
    setPinnedOfflineResult(null);
  }, [pinnedOfflineTargets]);

  const handleDownloadPinnedOffline = async () => {
    if (isOffline || isDownloadingPinnedOffline || pinnedOfflineTargets.length === 0) return;
    const totalImages = pinnedOfflineTargets.reduce((sum, target) => sum + target.photoIds.length, 0);
    setIsDownloadingPinnedOffline(true);
    setPinnedOfflineResult(null);
    setPinnedOfflineProgress({ done: 0, total: totalImages });
    let completedBefore = 0;
    let totalDownloaded = 0;
    let totalFailed = 0;
    let abortedOffline = false;
    try {
      const { downloadCategoryForOffline } = await import("./utils/cloudSync");
      for (const target of pinnedOfflineTargets) {
        if (!isMountedRef.current || (typeof navigator !== "undefined" && !navigator.onLine)) {
          abortedOffline = true;
          break;
        }
        const result = await downloadCategoryForOffline(target.poseKey, target.photoIds, (done, catTotal) => {
          if (!isMountedRef.current) return;
          const catSize = target.photoIds.length;
          const catDone = catTotal > 0 ? Math.max(0, catSize - catTotal) + done : catSize;
          setPinnedOfflineProgress({
            done: Math.min(totalImages, completedBefore + catDone),
            total: totalImages,
          });
        });
        totalDownloaded += result.downloaded;
        totalFailed += result.failed;
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          abortedOffline = true;
        }
        completedBefore += target.photoIds.length;
        if (isMountedRef.current) {
          setPinnedOfflineProgress({
            done: Math.min(totalImages, completedBefore),
            total: totalImages,
          });
        }
        if (abortedOffline) break;
      }
      await refreshPhotoCounts();
      if (isMountedRef.current) {
        setPinnedOfflineResult({
          downloaded: totalDownloaded,
          failed: totalFailed,
          aborted: abortedOffline,
        });
      }
    } catch (error) {
      console.warn("Pinned batch offline download failed:", error);
      await refreshPhotoCounts();
      if (isMountedRef.current) {
        setPinnedOfflineResult({
          downloaded: totalDownloaded,
          failed: Math.max(1, totalFailed),
          aborted: abortedOffline,
        });
      }
    } finally {
      if (isMountedRef.current) {
        setIsDownloadingPinnedOffline(false);
        setPinnedOfflineProgress(null);
      }
    }
  };

  const toggleGridCols = () => {
    setGridCols((prev) => {
      const next: 2 | 3 = prev === 2 ? 3 : 2;
      safeSetLocalStorage(GRID_COLS_STORAGE_KEY, String(next));
      return next;
    });
  };

  useEffect(() => {
    if (!isCategoryDetailOpen || (currentSection !== "kyyeu" && currentSection !== "canhan")) {
      setShowScrollQuickActions(false);
      return;
    }
    const handleScroll = () => {
      setShowScrollQuickActions(window.scrollY > 300);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
    };
  }, [isCategoryDetailOpen, currentSection]);

  // Current active categories and poses
  const currentCategories = currentSection === "kyyeu" ? kyyeuData : canhanData;
  const currentCatIdx = currentSection === "kyyeu" ? activeKyyeuCatIdx : activeCanhanCatIdx;
  const currentCategory = currentCategories[currentCatIdx] || currentCategories[0];
  const currentCategoryIsPublic = Boolean(currentCategory &&
    (currentSection === "kyyeu" ? INITIAL_DATA_KYYEU : currentSection === "canhan" ? INITIAL_DATA_CANHAN : []).some((category) => category.id === currentCategory.id));
  const galleryKey = currentCategory && (currentSection === "kyyeu" || currentSection === "canhan")
    ? categoryGalleryKey(currentSection, currentCategory.id)
    : "";
  const {
    flatGalleryPhotos,
    setFlatGalleryPhotos,
    galleryPhotoUrls,
    refreshCategoryGalleryPhotos,
    currentCategoryCloudPhotoIds,
    currentCategoryOfflineReadyCount,
    isCurrentCategoryOfflineComplete,
    isDownloadingCategoryOffline,
    offlineDownloadProgress,
    handleDownloadCategoryForOffline,
  } = useCategoryGallery({
    galleryKey,
    isCategoryDetailOpen,
    categoryImages: currentCategory?.images,
    isOffline,
    onRefreshPhotoCounts: refreshPhotoCounts,
  });
  const refreshCategoryGalleryPhotosRef = useRef(refreshCategoryGalleryPhotos);
  refreshCategoryGalleryPhotosRef.current = refreshCategoryGalleryPhotos;
  const currentCategoryMatchesSearch = useMemo(() => {
    const q = searchQuery.trim();
    if (!q || !currentCategory) return true;
    return (
      matchesVietnameseQuery(currentCategory.label, q) ||
      matchesVietnameseQuery(currentCategory.description, q) ||
      flatGalleryPhotos.some((photo) => matchesVietnameseQuery(photo.note, q))
    );
  }, [searchQuery, currentCategory, flatGalleryPhotos]);

  const otherMatchingCategories = useMemo(() => {
    const normalized = normalizeVietnamese(searchQuery);
    if (!normalized || !isCategoryDetailOpen) return [];
    const all = [
      ...kyyeuData.map((category, categoryIndex) => ({ section: "kyyeu" as const, category, categoryIndex })),
      ...canhanData.map((category, categoryIndex) => ({ section: "canhan" as const, category, categoryIndex })),
    ];
    return all
      .filter(({ section, category }) =>
        !(section === currentSection && category.id === currentCategory?.id) &&
        (normalizeVietnamese(category.label).includes(normalized) ||
          normalizeVietnamese(category.description || "").includes(normalized)),
      )
      .slice(0, 8);
  }, [searchQuery, isCategoryDetailOpen, kyyeuData, canhanData, currentSection, currentCategory?.id]);

  useEffect(() => {
    if (deepLinkHandled.current) return;
    const params = new URLSearchParams(window.location.search);
    const section = params.get("section");
    const categoryId = params.get("category");
    if ((section !== "kyyeu" && section !== "canhan") || !categoryId) return;
    const categories = section === "kyyeu" ? kyyeuData : canhanData;
    const index = categories.findIndex((category) => category.id === categoryId);
    if (index < 0) return;
    deepLinkHandled.current = true;
    setRecentCategoryMap(recordCategoryVisit(section, categoryId));
    setCurrentSection(section);
    if (section === "kyyeu") setActiveKyyeuCatIdx(index);
    else setActiveCanhanCatIdx(index);
    setIsCategoryDetailOpen(true);
    setSearchQuery("");
  }, [kyyeuData, canhanData]);

  const createCategoryQr = async (section: "kyyeu" | "canhan", categoryId: string, label: string) => {
    if (isCreatingQr) return;
    setIsCreatingQr(true);
    try {
      const shareToken = await getOrCreateCategoryShareToken(section, categoryId);
      setQrShareTarget({ label, shareUrl: `https://posing-art-fn3f.vercel.app/share/${shareToken}` });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Không thể tạo mã QR chia sẻ.");
    } finally {
      setIsCreatingQr(false);
    }
  };

  const openLibraryCategory = (section: "kyyeu" | "canhan", categoryIndex: number) => {
    const categories = section === "kyyeu" ? kyyeuData : canhanData;
    const targetCategory = categories[categoryIndex];
    if (targetCategory) {
      setRecentCategoryMap(recordCategoryVisit(section, targetCategory.id));
    }
    setCurrentSection(section);
    if (section === "kyyeu") setActiveKyyeuCatIdx(categoryIndex);
    else setActiveCanhanCatIdx(categoryIndex);
    setIsCategoryDetailOpen(true);
    setSearchQuery("");
    setFilterStatus("all");
    setSelectedTags([]);
  };

  const openLibraryCategoryPhoto = (
    section: "kyyeu" | "canhan",
    categoryIndex: number,
    photo: PhotoRecord,
  ) => {
    pendingLightboxPhotoKeyRef.current = photo.cloudId ? `photo:${photo.cloudId}` : `local:${photo.id}`;
    openLibraryCategory(section, categoryIndex);
  };


  // Filtered poses
  const displayedGalleryImages = useMemo(() => {
    if (!currentCategory) return [];
    return currentCategory.images || [];
  }, [currentCategory]);

  useEffect(() => {
    let active = true;
    let syncing = false;
    let interval: number | null = null;
    const hasQueuedOfflineRecords = (): boolean => {
      try {
        const raw = safeGetLocalStorage("posing_art_offline_sync_queue");
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) && parsed.length > 0;
      } catch {
        return false;
      }
    };
    const syncWhileVisible = async (isVisibilityTrigger = false) => {
      if (!active || syncing || document.visibilityState !== "visible" || !navigator.onLine) return;
      const now = Date.now();
      if (isVisibilityTrigger && now - lastSyncAttemptRef.current < 30_000) return;
      lastSyncAttemptRef.current = now;
      syncing = true;
      try {
        const { getCloudStatus, performCloudSync } = await import("./utils/cloudSync");
        const [status, pendingPhotos] = await Promise.all([
          getCloudStatus(),
          hasPendingLocalPhotos(),
        ]);
        const hasOfflineQueue = hasQueuedOfflineRecords();
        const cloudUpdatedAt = typeof status.updatedAt === "number" ? status.updatedAt : 0;
        const cloudChanged = status.connected && cloudUpdatedAt > lastCloudUpdatedAtRef.current;
        if (cloudChanged) {
          lastCloudUpdatedAtRef.current = cloudUpdatedAt;
        }
        const shouldRunCloudSync = cloudChanged || pendingPhotos;
        const shouldRunFullSync = cloudChanged || pendingPhotos || hasOfflineQueue;
        const tasks: Promise<unknown>[] = [];
        if (shouldRunCloudSync) tasks.push(performCloudSync());
        if (shouldRunFullSync) tasks.push(performFullSync());
        if (tasks.length > 0) {
          await Promise.all(tasks);
          await refreshCategoryGalleryPhotosRef.current();
        }
      } catch (error) {
        console.warn("Foreground sync failed:", error);
      } finally {
        syncing = false;
      }
    };
    const stopInterval = () => {
      if (interval !== null) window.clearInterval(interval);
      interval = null;
    };
    const startInterval = () => {
      stopInterval();
      interval = window.setInterval(() => { void syncWhileVisible(false); }, 90_000);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        startInterval();
        void syncWhileVisible(true);
      } else {
        stopInterval();
      }
    };
    if (document.visibilityState === "visible") startInterval();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      active = false;
      stopInterval();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);
  const allGalleryViewerItems = useMemo<GalleryViewerItem[]>(() => {
    const seenItems = new Set<string>();
    const items: GalleryViewerItem[] = [];
    for (const image of displayedGalleryImages) {
      const localPhotoEntry = image.photoId
        ? galleryPhotoUrls.find(({ photo }) => photo.cloudId === image.photoId)
        : undefined;
      const key = image.photoId ? `photo:${image.photoId}` : `image:${image.id}`;
      if (seenItems.has(key)) continue;
      seenItems.add(key);
      const url = localPhotoEntry?.url || image.imageUrl || (image.photoId
        ? serverUrl(`/api/cloud/photo/${encodeURIComponent(image.photoId)}/image`)
        : "");
      if (!url) continue;
      const similarImageUrl = image.photoId
        ? serverUrl(`/api/cloud/photo/${encodeURIComponent(image.photoId)}/image`)
        : undefined;
      const cloudMeta = image.photoId ? cloudPhotoMetadataMap[image.photoId] : undefined;
      items.push({
        key,
        stableKey: getStableGalleryItemKey({ id: key, cloudId: image.photoId, localPhoto: localPhotoEntry?.photo }),
        url,
        similarImageUrl,
        cloudId: image.photoId,
        localPhoto: localPhotoEntry?.photo,
        tags: localPhotoEntry?.photo?.tags ?? cloudMeta?.tags,
        cuePrompt: localPhotoEntry?.photo?.cuePrompt ?? cloudMeta?.cuePrompt,
        canDelete: Boolean(image.photoId || localPhotoEntry),
      });
    }
    for (const { photo, url } of galleryPhotoUrls) {
      const key = photo.cloudId ? `photo:${photo.cloudId}` : `local:${photo.id}`;
      if (!seenItems.has(key)) {
        seenItems.add(key);
        const cloudMeta = photo.cloudId ? cloudPhotoMetadataMap[photo.cloudId] : undefined;
        items.push({
          key,
          stableKey: getStableGalleryItemKey({ id: key, cloudId: photo.cloudId, localPhoto: photo }),
          url,
          similarImageUrl: photo.cloudId ? serverUrl(`/api/cloud/photo/${encodeURIComponent(photo.cloudId)}/image`) : undefined,
          cloudId: photo.cloudId,
          localPhoto: photo,
          tags: photo.tags ?? cloudMeta?.tags,
          cuePrompt: photo.cuePrompt ?? cloudMeta?.cuePrompt,
          canDelete: true,
        });
      }
    }
    return items;
  }, [displayedGalleryImages, galleryPhotoUrls, cloudPhotoMetadataMap]);

  const galleryViewerItems = useMemo<GalleryViewerItem[]>(() => {
    const q = searchQuery.trim();
    const categoryTextMatches = !q || Boolean(
      currentCategory &&
      (matchesVietnameseQuery(currentCategory.label, q) || matchesVietnameseQuery(currentCategory.description, q)),
    );
    return allGalleryViewerItems.filter((item) => {
      const itemCuePrompt = item.cuePrompt ?? item.localPhoto?.cuePrompt;
      const itemTags = item.tags ?? item.localPhoto?.tags;
      if (q && !categoryTextMatches && !matchesVietnameseQuery(item.localPhoto?.note, q) && !matchesVietnameseQuery(itemCuePrompt, q)) {
        return false;
      }
      if (selectedTags.length > 0 && !matchesSelectedTags(itemTags, selectedTags)) {
        return false;
      }
      if (galleryFilter === "shotlist") return shotlistKeys.has(item.stableKey);
      if (galleryFilter === "captured") return capturedKeys.has(item.stableKey);
      if (galleryFilter === "uncaptured") return !capturedKeys.has(item.stableKey);
      return true;
    });
  }, [allGalleryViewerItems, searchQuery, currentCategory, galleryFilter, selectedTags, shotlistKeys, capturedKeys]);

  const categoryShotlistCount = useMemo(
    () => allGalleryViewerItems.filter((item) => shotlistKeys.has(item.stableKey)).length,
    [allGalleryViewerItems, shotlistKeys],
  );
  const categoryCapturedCount = useMemo(
    () => allGalleryViewerItems.filter((item) => capturedKeys.has(item.stableKey)).length,
    [allGalleryViewerItems, capturedKeys],
  );

  const handleToggleShotlist = useCallback((stableKey: string) => {
    if (!activeShotlistSession) return;
    toggleSessionShotlistItem(activeShotlistSession.id, stableKey);
    setShotlistSessions(getShotlistSessions());
  }, [activeShotlistSession]);

  const handleToggleCaptured = useCallback((stableKey: string) => {
    if (!activeShotlistSession) return;
    toggleSessionCapturedItem(activeShotlistSession.id, stableKey);
    setShotlistSessions(getShotlistSessions());
  }, [activeShotlistSession]);

  const handleSwitchShotlistSession = (sessionId: string) => {
    const switched = setActiveSessionId(sessionId);
    if (switched) {
      setActiveShotlistSessionId(switched.id);
      setShotlistSessions(getShotlistSessions());
    }
  };

  const handleCreateShotlistSession = () => {
    const name = window.prompt("Nhập tên buổi chụp mới (VD: Kỷ yếu 12A1, Ngoại cảnh Đà Lạt):", "")?.trim();
    if (!name) return;
    const shootDate = window.prompt("Ngày chụp (không bắt buộc, VD: 20/05/2026):", "")?.trim() || undefined;
    const created = createShotlistSession(name, shootDate);
    setShotlistSessions(getShotlistSessions());
    setActiveShotlistSessionId(created.id);
  };

  const handleDeleteActiveShotlistSession = () => {
    if (!activeShotlistSession || shotlistSessions.length <= 1) return;
    if (!window.confirm(`Xóa buổi chụp "${activeShotlistSession.name}"? Ảnh trong thư viện không bị xóa.`)) return;
    const result = deleteShotlistSession(activeShotlistSession.id);
    if (result.deleted) {
      setShotlistSessions(result.sessions);
      setActiveShotlistSessionId(result.activeSessionId);
    }
  };

  const handleResetCapturedOnly = () => {
    if (!activeShotlistSession) return;
    if (!window.confirm(`Đặt lại trạng thái Đã chụp (✓) cho buổi "${activeShotlistSession.name}"? Danh sách Shotlist và các buổi chụp khác vẫn được giữ nguyên.`)) return;
    resetSessionCaptured(activeShotlistSession.id);
    setShotlistSessions(getShotlistSessions());
  };

  const handleShareActiveShotlistQr = async () => {
    if (!activeShotlistSession || isCreatingShotlistQr) return;
    const cloudPhotoIds = activeShotlistSession.itemKeys
      .filter((key) => key.startsWith("cloud:"))
      .map((key) => key.slice("cloud:".length));
    if (cloudPhotoIds.length === 0) {
      window.alert("Shotlist của buổi chụp này chưa có ảnh Cloud nào. Hãy bấm Ghim (Shotlist) trên các ảnh đã đồng bộ trước khi tạo QR cho khách/mẫu.");
      return;
    }
    const user = getCurrentUser();
    if (!user?.token) {
      window.alert("Vui lòng đăng nhập tài khoản để tạo link QR Shotlist cho khách/mẫu.");
      return;
    }
    setIsCreatingShotlistQr(true);
    try {
      const res = await fetch(serverUrl("/api/public/shotlist"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          name: activeShotlistSession.name,
          shootDate: activeShotlistSession.shootDate,
          photoIds: cloudPhotoIds.slice(0, 60),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success || !json.token) {
        throw new Error(json.error || "Không thể tạo link QR Shotlist.");
      }
      setSessionShareToken(activeShotlistSession.id, json.token);
      setShotlistSessions(getShotlistSessions());
      const origin = typeof window !== "undefined" && window.location.origin.startsWith("http")
        ? window.location.origin
        : "https://posing-art-fn3f.vercel.app";
      setShotlistQrModal({
        name: activeShotlistSession.name,
        shootDate: activeShotlistSession.shootDate,
        shareUrl: `${origin}/?shotlist=${encodeURIComponent(json.token)}`,
        photoCount: Math.min(cloudPhotoIds.length, 60),
      });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Không thể tạo mã QR Shotlist.");
    } finally {
      setIsCreatingShotlistQr(false);
    }
  };

  const activeSessionShotlistCapturedCount = useMemo(() => {
    if (!activeShotlistSession) return 0;
    return activeShotlistSession.itemKeys.filter((key) => capturedKeys.has(key)).length;
  }, [activeShotlistSession, capturedKeys]);

  const moveGallery = useCallback((direction: -1 | 1) => {
    if (galleryViewerItems.length < 2) return;
    setGallerySlideDirection(direction);
    setGalleryLightboxIndex((index) => index === null ? null : (index + direction + galleryViewerItems.length) % galleryViewerItems.length);
  }, [galleryViewerItems.length]);
  const moveGalleryRandom = useCallback(() => {
    const total = galleryViewerItems.length;
    if (total < 2) return;
    setGallerySlideDirection(1);
    setGalleryLightboxIndex((index) => {
      if (index === null) return null;
      const offset = 1 + Math.floor(Math.random() * (total - 1));
      return (index + offset) % total;
    });
  }, [galleryViewerItems.length]);
  const openRandomGalleryImage = () => {
    if (!galleryViewerItems.length) return;
    setGallerySlideDirection(1);
    setGalleryLightboxIndex(Math.floor(Math.random() * galleryViewerItems.length));
  };
  const safeLightboxIndex =
    galleryLightboxIndex !== null && galleryLightboxIndex < galleryViewerItems.length
      ? galleryLightboxIndex
      : null;

  // Keep Android back-button stack synchronized with latest React state (zero stale closures).
  backStackHandlerRef.current = () => {
    if (isCueCardOpen) {
      setIsCueCardOpen(false);
      return;
    }
    if (safeLightboxIndex !== null) {
      setGalleryLightboxIndex(null);
      return;
    }
    if (showBackupModal) {
      setShowBackupModal(false);
      return;
    }
    if (showPersonalModal || showSettingsModal) {
      setShowPersonalModal(false);
      setShowSettingsModal(false);
      return;
    }
    if (activeAdvisorModal) {
      setActiveAdvisorModal(null);
      return;
    }
    if (activeEditCover) {
      setActiveEditCover(null);
      return;
    }
    if (qrShareTarget) {
      setQrShareTarget(null);
      return;
    }
    if (shotlistQrModal) {
      setShotlistQrModal(null);
      return;
    }
    if (activePoseModal) {
      setActivePoseModal(null);
      return;
    }
    if (recompressReport) {
      setRecompressReport(null);
      return;
    }
    if (customModalConfig.isOpen) {
      setCustomModalConfig({ isOpen: false });
      return;
    }
    if (showInstallModal) {
      setShowInstallModal(false);
      return;
    }
    if (categoryDeleteCandidate) {
      if (!isDeletingCategory) setCategoryDeleteCandidate(null);
      return;
    }
    if (isBatchTagMode) {
      setIsBatchTagMode(false);
      setBatchSelectedKeys(new Set());
      setBatchTagsToAdd([]);
      setBatchTagNotice(null);
      return;
    }
    if (isCategoryDetailOpen) {
      setIsCategoryDetailOpen(false);
      setSearchQuery("");
      setSelectedTags([]);
      return;
    }
    if (currentSectionRef.current !== "home") {
      window.history.back();
      return;
    }
    void CapacitorApp.exitApp();
  };

  useEffect(() => {
    if (!pendingLightboxPhotoKeyRef.current || !isCategoryDetailOpen || galleryViewerItems.length === 0) return;
    const targetIndex = galleryViewerItems.findIndex((item) => item.key === pendingLightboxPhotoKeyRef.current);
    if (targetIndex >= 0) {
      pendingLightboxPhotoKeyRef.current = null;
      setGallerySlideDirection(1);
      setGalleryLightboxIndex(targetIndex);
    }
  }, [galleryViewerItems, isCategoryDetailOpen]);

  const handleUpdateGalleryItemMetadata = useCallback(
    async (
      item: GalleryViewerItem,
      patch: { tags: string[]; cuePrompt: string },
    ): Promise<{ notice?: string; isWarning?: boolean } | void> => {
      const normalizedPatch = {
        tags: normalizePoseTags(patch.tags),
        cuePrompt: normalizeCuePrompt(patch.cuePrompt),
      };

      if (item.localPhoto?.id) {
        const updated = await updateLocalPhotoMetadata(item.localPhoto.id, normalizedPatch);
        if (updated) {
          setFlatGalleryPhotos((prev) =>
            prev.map((photo) =>
              photo.id === updated.id
                ? { ...photo, tags: updated.tags, cuePrompt: updated.cuePrompt }
                : photo,
            ),
          );
        }
        if (item.cloudId) {
          const { updateCloudPhotoMetadata } = await import("./utils/cloudSync");
          const ok = await updateCloudPhotoMetadata(item.cloudId, normalizedPatch);
          if (!ok) {
            return {
              notice: "Đã lưu trên máy (chưa đồng bộ cloud)",
              isWarning: true,
            };
          }
          setCloudPhotoMetadataMap((prev) => ({
            ...prev,
            [item.cloudId!]: normalizedPatch,
          }));
        }
        return;
      }

      if (item.cloudId) {
        const { updateCloudPhotoMetadata } = await import("./utils/cloudSync");
        const ok = await updateCloudPhotoMetadata(item.cloudId, normalizedPatch);
        if (!ok) {
          throw new Error(
            "Không thể lưu lên cloud (kiểm tra đăng nhập / quyền sở hữu hoặc tải ảnh offline trước)",
          );
        }
        setCloudPhotoMetadataMap((prev) => ({
          ...prev,
          [item.cloudId!]: normalizedPatch,
        }));
      }
    },
    [setFlatGalleryPhotos],
  );

  useEffect(() => {
    if (galleryLightboxIndex === null) return;
    if (galleryViewerItems.length === 0) {
      setGalleryLightboxIndex(null);
      setIsCueCardOpen(false);
    } else if (galleryLightboxIndex >= galleryViewerItems.length) {
      setGalleryLightboxIndex(galleryViewerItems.length - 1);
    }
  }, [galleryLightboxIndex, galleryViewerItems.length]);

  useEffect(() => {
    setGalleryLightboxIndex(null);
    setIsCueCardOpen(false);
    setShowInspirationDrawer(false);
    setGalleryFilter("all");
    setSelectedTags([]);
    setIsBatchTagMode(false);
    setBatchSelectedKeys(new Set());
    setBatchTagsToAdd([]);
    setBatchTagNotice(null);
    autoTagAbortRef.current?.abort();
    autoTagAbortRef.current = null;
    setIsAutoTaggingCategory(false);
    setAutoTagProgress(null);
    setAutoTagNotice(null);
  }, [galleryKey, isCategoryDetailOpen]);

  const untaggedGalleryItems = useMemo(
    () => allGalleryViewerItems.filter((item) => !item.tags || item.tags.length === 0),
    [allGalleryViewerItems],
  );

  const untaggedLibraryItems = useMemo(
    () =>
      collectUntaggedLibraryPhotos({
        kyyeuData,
        canhanData,
        localPhotos: localPhotoMetas,
        cloudPhotoMetadataMap,
      }),
    [kyyeuData, canhanData, localPhotoMetas, cloudPhotoMetadataMap],
  );

  const handleAutoTagLibrary = useCallback(async () => {
    if (isAutoTaggingLibrary || isAutoTaggingCategory || !isOnline || untaggedLibraryItems.length === 0) return;

    libraryAutoTagAbortRef.current?.abort();
    const controller = new AbortController();
    libraryAutoTagAbortRef.current = controller;

    if (libraryAutoTagNoticeTimerRef.current !== null) {
      window.clearTimeout(libraryAutoTagNoticeTimerRef.current);
      libraryAutoTagNoticeTimerRef.current = null;
    }

    setIsAutoTaggingLibrary(true);
    setLibraryAutoTagNotice(null);

    let updateCloudPhotoMetadataFn:
      | ((cloudId: string, patch: { tags?: string[]; cuePrompt?: string; note?: string }) => Promise<boolean>)
      | null = null;

    const getCloudUpdater = async () => {
      if (!updateCloudPhotoMetadataFn) {
        updateCloudPhotoMetadataFn = (await import("./utils/cloudSync")).updateCloudPhotoMetadata;
      }
      return updateCloudPhotoMetadataFn;
    };

    try {
      const freshLocalPhotos = await getAllPhotos();
      if (!isMountedRef.current || controller.signal.aborted) return;

      const targetItems = collectUntaggedLibraryPhotos({
        kyyeuData,
        canhanData,
        localPhotos: freshLocalPhotos,
        cloudPhotoMetadataMap,
      });

      if (targetItems.length === 0) {
        await refreshLocalPhotoMetas();
        return;
      }

      setLibraryAutoTagProgress({
        done: 0,
        total: targetItems.length,
        tagged: 0,
        failed: 0,
        rateLimited: false,
      });

      const summary = await runFastBatchAutoTagQueue(targetItems, {
        batchSize: 4,
        concurrency: 2,
        delayMs: 250,
        signal: controller.signal,
        getId: (item) => item.key,
        getSource: (item) =>
          item.localPhoto
            ? item.localPhoto.thumbBlob || item.localPhoto.blob || null
            : item.imageUrl || (item.cloudId ? serverUrl(`/api/cloud/photo/${encodeURIComponent(item.cloudId)}/image`) : null),
        getCategoryLabel: (item) => item.categoryLabel,
        onItemTagged: async (item, result) => {
          if (item.localPhoto?.id) {
            const nextCuePrompt = item.cuePrompt || item.localPhoto.cuePrompt || result.cuePrompt;
            const updated = await updateLocalPhotoMetadata(item.localPhoto.id, {
              tags: result.tags,
              cuePrompt: nextCuePrompt,
            });
            if (updated && isMountedRef.current) {
              const savedTags = updated.tags ?? result.tags;
              const savedCue = updated.cuePrompt ?? nextCuePrompt;
              setLocalPhotoMetas((prev) =>
                prev.map((photo) =>
                  photo.id === updated.id
                    ? { ...photo, tags: savedTags, cuePrompt: savedCue }
                    : photo,
                ),
              );
              if (item.poseKey === galleryKey) {
                setFlatGalleryPhotos((prev) =>
                  prev.map((photo) =>
                    photo.id === updated.id
                      ? { ...photo, tags: savedTags, cuePrompt: savedCue }
                      : photo,
                  ),
                );
              }
            }
            const targetCloudId = updated?.cloudId || item.cloudId;
            if (targetCloudId) {
              const savedTags = normalizePoseTags(updated?.tags ?? result.tags);
              const savedCue = normalizeCuePrompt(updated?.cuePrompt ?? nextCuePrompt);
              if (isMountedRef.current) {
                setCloudPhotoMetadataMap((prev) => ({
                  ...prev,
                  [targetCloudId]: {
                    tags: savedTags,
                    cuePrompt: savedCue,
                  },
                }));
              }
              void getCloudUpdater()
                .then((updater) =>
                  updater(targetCloudId, {
                    tags: savedTags,
                    cuePrompt: savedCue,
                  }),
                )
                .catch(() => {});
            }
            window.dispatchEvent(
              new CustomEvent("posing_photo_metadata_updated", {
                detail: { poseKey: item.poseKey },
              }),
            );
            return;
          }

          if (item.cloudId) {
            const nextCuePrompt = item.cuePrompt || result.cuePrompt;
            const updater = await getCloudUpdater();
            const ok = await updater(item.cloudId, {
              tags: result.tags,
              cuePrompt: nextCuePrompt,
            });
            if (!ok) {
              throw new Error("cloud_metadata_update_failed");
            }
            if (isMountedRef.current) {
              setCloudPhotoMetadataMap((prev) => ({
                ...prev,
                [item.cloudId!]: {
                  tags: normalizePoseTags(result.tags),
                  cuePrompt: normalizeCuePrompt(nextCuePrompt),
                },
              }));
            }
            window.dispatchEvent(
              new CustomEvent("posing_photo_metadata_updated", {
                detail: { poseKey: item.poseKey },
              }),
            );
          }
        },
        onProgress: (progress) => {
          if (isMountedRef.current && libraryAutoTagAbortRef.current === controller) {
            setLibraryAutoTagProgress(progress);
          }
        },
      });

      if (!isMountedRef.current || libraryAutoTagAbortRef.current !== controller) return;
      if (summary.rateLimited || summary.aborted) {
        setLibraryAutoTagNotice({
          text: summary.rateLimited
            ? `AI tạm chạm giới hạn quota hoặc mất mạng. Đã gắn tag ${summary.tagged}/${summary.total} ảnh — lần sau bấm tiếp sẽ quét nốt phần còn lại.`
            : `Đã gắn tag ${summary.tagged}/${summary.total} ảnh — lần sau bấm tiếp sẽ quét nốt phần còn lại.`,
          isWarning: summary.rateLimited,
        });
      } else if (summary.tagged > 0) {
        setLibraryAutoTagNotice({
          text:
            summary.failed > 0
              ? `✓ AI đã gắn tag ${summary.tagged}/${summary.total} ảnh (${summary.failed} ảnh chưa quét được — lần sau bấm tiếp để quét nốt).`
              : `✓ AI đã gắn tag xong toàn bộ ${summary.tagged}/${summary.total} ảnh trong thư viện.`,
        });
      } else if (summary.failed > 0) {
        setLibraryAutoTagNotice({
          text: `Không thể tự gắn tag cho ${summary.failed} ảnh lúc này.`,
          isWarning: true,
        });
      }

      libraryAutoTagNoticeTimerRef.current = window.setTimeout(() => {
        if (isMountedRef.current) setLibraryAutoTagNotice(null);
      }, 7000);
    } finally {
      if (libraryAutoTagAbortRef.current === controller) {
        libraryAutoTagAbortRef.current = null;
        if (isMountedRef.current) {
          setIsAutoTaggingLibrary(false);
          setLibraryAutoTagProgress(null);
          void refreshLocalPhotoMetas();
        }
      }
    }
  }, [
    isAutoTaggingLibrary,
    isAutoTaggingCategory,
    isOnline,
    untaggedLibraryItems.length,
    kyyeuData,
    canhanData,
    cloudPhotoMetadataMap,
    galleryKey,
    setFlatGalleryPhotos,
    refreshLocalPhotoMetas,
  ]);

  const handleAutoTagCategory = useCallback(async () => {
    if (isAutoTaggingCategory || isAutoTaggingLibrary || !isOnline || untaggedGalleryItems.length === 0) return;

    autoTagAbortRef.current?.abort();
    const controller = new AbortController();
    autoTagAbortRef.current = controller;

    if (autoTagNoticeTimerRef.current !== null) {
      window.clearTimeout(autoTagNoticeTimerRef.current);
      autoTagNoticeTimerRef.current = null;
    }

    const targetItems = [...untaggedGalleryItems];
    setIsAutoTaggingCategory(true);
    setAutoTagNotice(null);
    setAutoTagProgress({
      done: 0,
      total: targetItems.length,
      tagged: 0,
      failed: 0,
      rateLimited: false,
    });

    let updateCloudPhotoMetadataFn:
      | ((cloudId: string, patch: { tags?: string[]; cuePrompt?: string; note?: string }) => Promise<boolean>)
      | null = null;

    const getCloudUpdater = async () => {
      if (!updateCloudPhotoMetadataFn) {
        updateCloudPhotoMetadataFn = (await import("./utils/cloudSync")).updateCloudPhotoMetadata;
      }
      return updateCloudPhotoMetadataFn;
    };

    try {
      const summary = await runFastBatchAutoTagQueue(targetItems, {
        batchSize: 4,
        concurrency: 2,
        delayMs: 250,
        signal: controller.signal,
        getId: (item) => item.key,
        getSource: (item) =>
          item.localPhoto ? item.localPhoto.thumbBlob || item.localPhoto.blob : item.url || null,
        getCategoryLabel: () => currentCategory?.label,
        onItemTagged: async (item, result) => {
          if (item.localPhoto?.id) {
            const nextCuePrompt = item.cuePrompt || item.localPhoto.cuePrompt || result.cuePrompt;
            const updated = await updateLocalPhotoMetadata(item.localPhoto.id, {
              tags: result.tags,
              cuePrompt: nextCuePrompt,
            });
            if (updated) {
              const savedTags = updated.tags ?? result.tags;
              const savedCue = updated.cuePrompt ?? nextCuePrompt;
              setFlatGalleryPhotos((prev) =>
                prev.map((photo) =>
                  photo.id === updated.id
                    ? { ...photo, tags: savedTags, cuePrompt: savedCue }
                    : photo,
                ),
              );
              setLocalPhotoMetas((prev) =>
                prev.map((photo) =>
                  photo.id === updated.id
                    ? { ...photo, tags: savedTags, cuePrompt: savedCue }
                    : photo,
                ),
              );
            }
            const targetCloudId = updated?.cloudId || item.cloudId;
            if (targetCloudId) {
              const savedTags = normalizePoseTags(updated?.tags ?? result.tags);
              const savedCue = normalizeCuePrompt(updated?.cuePrompt ?? nextCuePrompt);
              setCloudPhotoMetadataMap((prev) => ({
                ...prev,
                [targetCloudId]: {
                  tags: savedTags,
                  cuePrompt: savedCue,
                },
              }));
              void getCloudUpdater()
                .then((updater) =>
                  updater(targetCloudId, {
                    tags: savedTags,
                    cuePrompt: savedCue,
                  }),
                )
                .catch(() => {});
            }
            window.dispatchEvent(
              new CustomEvent("posing_photo_metadata_updated", {
                detail: { poseKey: galleryKey },
              }),
            );
            return;
          }

          if (item.cloudId) {
            const nextCuePrompt = item.cuePrompt || result.cuePrompt;
            const updater = await getCloudUpdater();
            const ok = await updater(item.cloudId, {
              tags: result.tags,
              cuePrompt: nextCuePrompt,
            });
            if (!ok) {
              throw new Error("cloud_metadata_update_failed");
            }
            setCloudPhotoMetadataMap((prev) => ({
              ...prev,
              [item.cloudId!]: {
                tags: normalizePoseTags(result.tags),
                cuePrompt: normalizeCuePrompt(nextCuePrompt),
              },
            }));
            window.dispatchEvent(
              new CustomEvent("posing_photo_metadata_updated", {
                detail: { poseKey: galleryKey },
              }),
            );
          }
        },
        onProgress: (progress) => {
          if (isMountedRef.current && autoTagAbortRef.current === controller) {
            setAutoTagProgress(progress);
          }
        },
      });

      if (!isMountedRef.current || autoTagAbortRef.current !== controller) return;
      if (summary.rateLimited) {
        setAutoTagNotice({
          text: `AI tạm dừng do chạm giới hạn quota hoặc mất mạng (đã gắn tag ${summary.tagged} ảnh).`,
          isWarning: true,
        });
      } else if (summary.aborted) {
        setAutoTagNotice({
          text: `Đã dừng quét AI (đã gắn tag ${summary.tagged} ảnh).`,
        });
      } else if (summary.tagged > 0) {
        setAutoTagNotice({
          text: `✓ AI đã gắn tag cho ${summary.tagged}/${summary.total} ảnh.`,
        });
      } else if (summary.failed > 0) {
        setAutoTagNotice({
          text: `Không thể tự gắn tag cho ${summary.failed} ảnh lúc này.`,
          isWarning: true,
        });
      }

      autoTagNoticeTimerRef.current = window.setTimeout(() => {
        if (isMountedRef.current) setAutoTagNotice(null);
      }, 5000);
    } finally {
      if (autoTagAbortRef.current === controller) {
        autoTagAbortRef.current = null;
        if (isMountedRef.current) {
          setIsAutoTaggingCategory(false);
          setAutoTagProgress(null);
        }
      }
    }
  }, [isAutoTaggingCategory, isAutoTaggingLibrary, isOnline, untaggedGalleryItems, currentCategory?.label, galleryKey, setFlatGalleryPhotos]);

  const handleToggleBatchTagMode = useCallback(() => {
    setIsBatchTagMode((prev) => {
      if (prev) {
        setBatchSelectedKeys(new Set());
        setBatchTagsToAdd([]);
        setBatchTagNotice(null);
      } else {
        setBatchTagNotice(null);
      }
      return !prev;
    });
  }, []);

  const handleToggleBatchSelect = useCallback((itemKey: string) => {
    setBatchSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(itemKey)) next.delete(itemKey);
      else next.add(itemKey);
      return next;
    });
    setBatchTagNotice(null);
  }, []);

  const handleApplyBatchTags = useCallback(async () => {
    if (isApplyingBatchTags || batchSelectedKeys.size === 0 || batchTagsToAdd.length === 0) return;
    const selectedItems = allGalleryViewerItems.filter((item) => batchSelectedKeys.has(item.key));
    if (selectedItems.length === 0) return;
    setIsApplyingBatchTags(true);
    setBatchTagNotice(null);
    try {
      let updatedCount = 0;
      let cloudFailedCount = 0;
      const failedKeys = new Set<string>();
      const localPatches = new Map<number, string[]>();
      const cloudPatches: Record<string, { tags: string[]; cuePrompt: string }> = {};
      let updateCloudPhotoMetadataFn:
        | ((cloudId: string, patch: { tags?: string[]; cuePrompt?: string; note?: string }) => Promise<boolean>)
        | null = null;

      if (selectedItems.some((item) => Boolean(item.cloudId))) {
        const mod = await import("./utils/cloudSync");
        updateCloudPhotoMetadataFn = mod.updateCloudPhotoMetadata;
      }

      for (const item of selectedItems) {
        const mergedTags = mergeBatchTags(item.tags ?? item.localPhoto?.tags, batchTagsToAdd);
        let localUpdated = false;
        let cloudUpdated = false;
        if (item.localPhoto?.id) {
          const updated = await updateLocalPhotoMetadata(item.localPhoto.id, { tags: mergedTags });
          if (updated) {
            localPatches.set(updated.id, updated.tags || mergedTags);
            localUpdated = true;
          }
        }
        if (item.cloudId) {
          const ok = updateCloudPhotoMetadataFn
            ? await updateCloudPhotoMetadataFn(item.cloudId, { tags: mergedTags })
            : false;
          if (ok === true) {
            cloudPatches[item.cloudId] = {
              tags: mergedTags,
              cuePrompt: normalizeCuePrompt(item.cuePrompt ?? item.localPhoto?.cuePrompt),
            };
            cloudUpdated = true;
          } else {
            cloudFailedCount += 1;
            failedKeys.add(item.key);
          }
        }
        if (localUpdated || cloudUpdated) {
          updatedCount += 1;
        }
      }

      if (localPatches.size > 0) {
        setFlatGalleryPhotos((prev) =>
          prev.map((photo) =>
            localPatches.has(photo.id) ? { ...photo, tags: localPatches.get(photo.id)! } : photo,
          ),
        );
      }
      if (Object.keys(cloudPatches).length > 0) {
        setCloudPhotoMetadataMap((prev) => ({ ...prev, ...cloudPatches }));
      }
      setBatchSelectedKeys(failedKeys);
      setBatchTagNotice(
        cloudFailedCount > 0
          ? {
              text: `Đã gắn tag cho ${updatedCount} ảnh (${cloudFailedCount} ảnh cloud chưa lưu được)`,
              isWarning: true,
            }
          : { text: `Đã gắn tag cho ${updatedCount} ảnh` },
      );
    } finally {
      setIsApplyingBatchTags(false);
    }
  }, [allGalleryViewerItems, batchSelectedKeys, batchTagsToAdd, isApplyingBatchTags, setFlatGalleryPhotos]);
  useEffect(() => {
    if (safeLightboxIndex === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (isCueCardOpen) setIsCueCardOpen(false);
        else setGalleryLightboxIndex(null);
      }
      if (event.key === "ArrowLeft") moveGallery(-1);
      if (event.key === "ArrowRight") moveGallery(1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [safeLightboxIndex, galleryViewerItems.length, moveGallery, isCueCardOpen]);

  const deleteGalleryViewerItem = async () => {
    const item = safeLightboxIndex === null ? undefined : galleryViewerItems[safeLightboxIndex];
    if (!item || (!item.cloudId && !item.localPhoto) || !isAdminSessionVerified) return;
    if (!window.confirm("Bạn có chắc muốn xóa ảnh này khỏi danh mục và Cloud Drive?")) return;
    try {
      if (item.localPhoto) await deletePhoto(item.localPhoto.id, item.cloudId);
      else if (item.cloudId) {
        const { deletePhotoFromCloud } = await import("./utils/cloudSync");
        await deletePhotoFromCloud(item.cloudId);
      }
      if (item.cloudId && currentCategory) {
        const removePhotoReference = (categories: CategoryItem[]) => categories.map((category) => category.id === currentCategory.id
          ? { ...category, images: (category.images || []).filter((image) => image.photoId !== item.cloudId) }
          : category);
        if (currentSection === "kyyeu") setKyyeuData(removePhotoReference);
        else if (currentSection === "canhan") setCanhanData(removePhotoReference);
      }
      setGalleryLightboxIndex(null);
      await refreshCategoryGalleryPhotos();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Không thể xóa ảnh. Hãy thử lại khi có kết nối và quyền quản trị.");
    }
  };

  const openCategoryGallery = () => {
    if (!currentCategory || !galleryKey) return;
    setActivePoseModal({
      pose: { id: galleryKey, title: currentCategory.label, desc: "", tips: [] },
      categoryName: currentCategory.label,
      poseKey: galleryKey,
    });
  };

  // Actions
  const handleToggleDone = (poseKey: string) => {
    const isDone = safeGetLocalStorage(`done-${poseKey}`) === "true";
    safeSetLocalStorage(`done-${poseKey}`, String(!isDone));
    void syncSavedPose(poseKey, { isCompleted: !isDone }, !isDone);
    setDoneVersion((v) => v + 1);
  };

  const handleResetSession = () => {
    const prefix = currentSection === "home" ? "done-" : `done-${currentSection}-`;
    const keysToRemove: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(prefix)) {
          keysToRemove.push(key);
        }
      }
    } catch {
      // Ignore storage access errors in private mode / restricted WebViews.
    }
    keysToRemove.forEach((k) => {
      safeRemoveLocalStorage(k);
      const poseKey = k.slice("done-".length);
      void syncSavedPose(poseKey, { isCompleted: false }, false);
    });
    setDoneVersion((v) => v + 1);
  };

  const handleAddCategory = (section: "kyyeu" | "canhan", newCat: CategoryItem) => {
    const updater = section === "kyyeu" ? setKyyeuData : setCanhanData;
    updater((prev) => [...prev, { ...newCat, images: newCat.images || [] }]);
    void syncRecord("personalConcept", `library-category:${section}:${newCat.id}`, {
      kind: "posing-art-category-v1",
      section,
      category: { ...newCat, images: newCat.images || [] },
    });
  };

  const handleRepublishCategories = async () => {
    if (!isAdminSessionVerified || isRepublishingCategories) return;
    setIsRepublishingCategories(true);
    try {
      const result = await republishLibraryCategories({ kyyeu: kyyeuData, canhan: canhanData });
      window.alert(`Đã đẩy ${result.upserted} danh mục tùy chỉnh lên cloud.`);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Không thể đồng bộ lại danh mục.");
    } finally {
      setIsRepublishingCategories(false);
    }
  };

  const handleRecompressPhotos = async () => {
    if (!isAdminSessionVerified || isRecompressingPhotos) return;
    const token = getAdminToken();
    if (!token) return window.alert("Không tìm thấy phiên Admin. Vui lòng đăng nhập lại.");
    setIsRecompressingPhotos(true);
    try {
      const send = (dryRun: boolean) => fetch(serverUrl("/api/cloud/admin/recompress-photos"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ dryRun, maxEdge: 1200, quality: 75 }),
      });
      const previewResponse = await send(true);
      const preview = await previewResponse.json();
      if (!previewResponse.ok || !preview.success) throw new Error(preview.error || "Không thể chạy thử nén ảnh.");
      const savingsMb = (preview.savedBytes / 1024 / 1024).toFixed(1);
      if (!window.confirm(`Chạy thử xong: ${preview.recompressed} ảnh có thể nén, dự kiến giảm ${savingsMb} MB; ${preview.skipped} ảnh không giảm đủ 20%, ${preview.failed} ảnh lỗi. Bạn muốn nén và lưu các ảnh đủ điều kiện?`)) {
        setRecompressReport(preview as RecompressReport);
        return;
      }
      const resultResponse = await send(false);
      const result = await resultResponse.json();
      if (!resultResponse.ok || !result.success) throw new Error(result.error || "Không thể nén ảnh.");
      setRecompressReport(result as RecompressReport);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Không thể nén ảnh cũ.");
    } finally {
      setIsRecompressingPhotos(false);
    }
  };

  const saveLibraryRename = async (rename: Omit<LibraryRename, "id" | "kind">) => {
    if (!isAdminSessionVerified) return;
    try {
      await renameLibraryItem({ kind: rename.targetKind, section: rename.section, categoryId: rename.categoryId, poseId: rename.poseId, label: rename.label });
      const id = `rename:${rename.targetKind}:${rename.section}:${rename.categoryId || ""}:${rename.poseId || ""}`;
      const entry: LibraryRename = { ...rename, id, kind: "libraryRename" };
      const renames = readLibraryRenames().filter((item) => item.id !== id).concat(entry);
      safeSetLocalStorage(LIBRARY_RENAMES_KEY, JSON.stringify(renames));
      setKyyeuData((categories) => applyCategoryRenames(categories, "kyyeu", renames));
      setCanhanData((categories) => applyCategoryRenames(categories, "canhan", renames));
      if (rename.targetKind === "section") setSectionNames((names) => ({ ...names, [rename.section]: rename.label }));
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Không thể đổi tên. Vui lòng thử lại.");
    }
  };

  const promptRenameSection = (section: "kyyeu" | "canhan") => {
    if (!isAdminSessionVerified) return;
    const currentName = sectionNames[section];
    const nextName = window.prompt("Nhập tên mới:", currentName)?.trim();
    if (!nextName || nextName === currentName) return;
    const otherName = sectionNames[section === "kyyeu" ? "canhan" : "kyyeu"];
    if (nextName.toLocaleLowerCase("vi-VN") === otherName.toLocaleLowerCase("vi-VN")) return window.alert("Tên này đã được sử dụng ở cùng cấp.");
    void saveLibraryRename({ targetKind: "section", section, label: nextName });
  };

  const promptRenameCategory = (section: "kyyeu" | "canhan", category: CategoryItem) => {
    if (!isAdminSessionVerified) return;
    const nextName = window.prompt("Nhập tên danh mục mới:", category.label)?.trim();
    if (!nextName || nextName === category.label) return;
    const siblings = (section === "kyyeu" ? kyyeuData : canhanData).filter((item) => item.id !== category.id);
    if (siblings.some((item) => item.label.trim().toLocaleLowerCase("vi-VN") === nextName.toLocaleLowerCase("vi-VN"))) return window.alert("Tên này đã được sử dụng trong cùng danh mục.");
    void saveLibraryRename({ targetKind: "category", section, categoryId: category.id, label: nextName });
  };

  const shareLibraryItem = async (title: string, description: string) => {
    const shareData = { title, text: description, url: window.location.href };
    try {
      if (navigator.share) await navigator.share(shareData);
      else {
        await navigator.clipboard.writeText(`${title} — ${description} ${window.location.href}`);
        window.alert("Đã sao chép nội dung chia sẻ.");
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) window.alert("Không thể chia sẻ mục này trên thiết bị hiện tại.");
    }
  };

  const downloadCategoryPhotos = async (section: "kyyeu" | "canhan", category: CategoryItem) => {
    const key = categoryGalleryKey(section, category.id);
    const storedPhotos = await getPhotosForPose(key);
    const photos: Array<{ blob: Blob; name: string }> = storedPhotos.map((photo, index) => ({
      blob: photo.blob,
      name: `${category.label}-anh-${index + 1}`,
    }));
    for (const [index, image] of (category.images || []).filter((item) => !item.photoId).entries()) {
      if (!image.imageUrl) continue;
      try {
        const response = await fetch(image.imageUrl);
        if (!response.ok) continue;
        photos.push({ blob: await response.blob(), name: `${category.label}-mau-${index + 1}` });
      } catch { /* Remote reference images may disallow cross-origin downloads. */ }
    }
    if (!photos.length) return window.alert("Danh mục này chưa có ảnh có thể tải xuống.");
    for (const [index, item] of photos.entries()) {
      const extension = item.blob.type.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
      await saveImageToDevice(item.blob, `${item.name}.${extension}`.replace(/[\\/:*?"<>|]/g, "-"));
      if (index < photos.length - 1) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    window.alert(`Đã gửi ${photos.length} ảnh tới thư mục tải xuống.`);
  };

  const handleDataRestored = (newKyyeu: CategoryItem[], newCanhan: CategoryItem[]) => {
      setKyyeuData(applyCategoryRenames(ensureUncategorizedCategory("kyyeu", newKyyeu), "kyyeu", readLibraryRenames()));
      setCanhanData(applyCategoryRenames(ensureUncategorizedCategory("canhan", newCanhan), "canhan", readLibraryRenames()));
    const kCover = safeGetLocalStorage("cover-section-kyyeu");
    if (kCover) setKyyeuCover(kCover);
    const cCover = safeGetLocalStorage("cover-section-canhan");
    if (cCover) setCanhanCover(cCover);
    setShotlistSessions(getShotlistSessions());
    setActiveShotlistSessionId(getActiveSessionId());
    refreshPhotoCounts();
    setDoneVersion((v) => v + 1);
  };

  const handleRestoreDefaultData = () => {
    const kyyeu = applyCategoryRenames(INITIAL_DATA_KYYEU, "kyyeu", readLibraryRenames());
    const canhan = applyCategoryRenames(INITIAL_DATA_CANHAN, "canhan", readLibraryRenames());
    setKyyeuData(kyyeu);
    setCanhanData(canhan);
    safeSetLocalStorage("kyyeu-data-v1", JSON.stringify(kyyeu));
    safeSetLocalStorage("canhan-data-v1", JSON.stringify(canhan));
  };

  // Save Cover Image Handler
  const handleSaveCoverImage = async (imageUrl: string) => {
    if (!activeEditCover) return;

    let syncData: CoverImageSyncData | null = null;

    if (activeEditCover.type === "section") {
      if (activeEditCover.sectionKey === "kyyeu") {
        setKyyeuCover(imageUrl);
        safeSetLocalStorage("cover-section-kyyeu", imageUrl);
        syncData = { kind: "section", sectionKey: "kyyeu", imageUrl };
      } else if (activeEditCover.sectionKey === "canhan") {
        setCanhanCover(imageUrl);
        safeSetLocalStorage("cover-section-canhan", imageUrl);
        syncData = { kind: "section", sectionKey: "canhan", imageUrl };
      }
    } else if (activeEditCover.type === "category" && activeEditCover.categoryId) {
      const sectionKey = currentSection === "kyyeu" ? "kyyeu" : "canhan";
      const updater = currentSection === "kyyeu" ? setKyyeuData : setCanhanData;
      updater((prev) =>
        prev.map((cat) => {
          if (cat.id === activeEditCover.categoryId) {
            return { ...cat, coverImage: imageUrl };
          }
          return cat;
        })
      );
      syncData = { kind: "category", sectionKey, targetId: activeEditCover.categoryId, imageUrl };
    } else if (activeEditCover.type === "pose" && activeEditCover.poseKey) {
      const targetKey = activeEditCover.poseKey;
      const sectionKey = currentSection === "kyyeu" ? "kyyeu" : "canhan";
      const updateList = (cats: CategoryItem[]) =>
        cats.map((cat, cIdx) => ({
          ...cat,
          poses: cat.poses.map((p, pIdx) => {
            const key = p.id || `${currentSection}-${cIdx}-${pIdx}`;
            if (key === targetKey || p.id === targetKey) {
              return { ...p, coverImage: imageUrl };
            }
            return p;
          }),
        }));

      if (currentSection === "kyyeu") {
        setKyyeuData((prev) => updateList(prev));
      } else {
        setCanhanData((prev) => updateList(prev));
      }
      syncData = { kind: "pose", sectionKey, targetId: targetKey, imageUrl };

      // If active modal is open, also update its pose cover
      if (activePoseModal && activePoseModal.poseKey === targetKey) {
        setActivePoseModal((prev) =>
          prev ? { ...prev, pose: { ...prev.pose, coverImage: imageUrl } } : null
        );
      }
    }

    if (syncData) await syncCoverImage(syncData);
    setActiveEditCover(null);
  };

  const showCoverToast = (text: string, isError = false) => {
    setCoverToast({ text, isError });
    if (coverToastTimerRef.current !== null) {
      window.clearTimeout(coverToastTimerRef.current);
    }
    coverToastTimerRef.current = window.setTimeout(() => {
      coverToastTimerRef.current = null;
      if (isMountedRef.current) setCoverToast(null);
    }, 2600);
  };

  const handleSetCurrentCategoryCover = async (imageUrl: string) => {
    if (!currentCategory || (currentSection !== "kyyeu" && currentSection !== "canhan") || !imageUrl) return;
    let persistentImageUrl = imageUrl.trim();
    if (!persistentImageUrl) return;

    if (persistentImageUrl.startsWith("blob:")) {
      const matchedEntry = galleryPhotoUrls.find((entry) => entry.url === persistentImageUrl);
      const matchedItem = allGalleryViewerItems.find((item) => item.url === persistentImageUrl);
      const cloudId = matchedEntry?.photo.cloudId || matchedItem?.cloudId;
      const imageVersion = matchedEntry?.photo.imageVersion ?? matchedItem?.localPhoto?.imageVersion;
      if (cloudId) {
        persistentImageUrl = serverUrl(
          `/api/cloud/photo/${encodeURIComponent(cloudId)}/image${imageVersion ? `?v=${imageVersion}` : ""}`,
        );
      } else {
        try {
          const response = await fetch(persistentImageUrl);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const rawBlob = await response.blob();
          const [{ createThumbnailBlob }, { blobToDataUrl }] = await Promise.all([
            import("./utils/imageProcessing"),
            import("./utils/cloudSync"),
          ]);
          const compressedBlob = (await createThumbnailBlob(rawBlob, 480, 0.78)) || rawBlob;
          const dataUrl = await blobToDataUrl(compressedBlob);
          if (!dataUrl || dataUrl.startsWith("blob:")) {
            throw new Error("Invalid data URL");
          }
          persistentImageUrl = dataUrl;
        } catch (error) {
          console.error("Không thể chuyển đổi ảnh tạm làm ảnh bìa:", error);
          showCoverToast("Không thể lưu ảnh bìa từ ảnh tạm, vui lòng thử lại", true);
          return;
        }
      }
    }

    if (persistentImageUrl.startsWith("blob:")) {
      showCoverToast("Không thể lưu ảnh bìa từ liên kết tạm", true);
      return;
    }

    const sectionKey = currentSection;
    const targetCategoryId = currentCategory.id;
    const sourceCategories = sectionKey === "kyyeu" ? kyyeuData : canhanData;
    const nextCategories = sourceCategories.map((cat) =>
      cat.id === targetCategoryId ? { ...cat, coverImage: persistentImageUrl } : cat,
    );
    if (sectionKey === "kyyeu") {
      setKyyeuData(nextCategories);
      safeSetLocalStorage("kyyeu-data-v1", JSON.stringify(nextCategories));
    } else {
      setCanhanData(nextCategories);
      safeSetLocalStorage("canhan-data-v1", JSON.stringify(nextCategories));
    }
    if (getCurrentUser()?.token) {
      await syncCoverImage({
        kind: "category",
        sectionKey,
        targetId: targetCategoryId,
        imageUrl: persistentImageUrl,
      });
    }
    showCoverToast("Đã đặt làm ảnh bìa danh mục");
  };

  const requestCategoryDeletion = async (section: "kyyeu" | "canhan", category: CategoryItem, categoryIndex: number) => {
    if (!isAdminSessionVerified) return;
    const galleryKey = categoryGalleryKey(section, category.id);
    const poseKeys = [...category.poses.map((pose, poseIndex) => pose.id || `${section}-${categoryIndex}-${poseIndex}`), galleryKey];
    const localPhotoCount = poseKeys.reduce((count, key) => count + (photoCounts[key] || 0), 0);
    setCategoryDeleteError("");
    try {
      const preview = await previewCategoryDeletion({ section, categoryId: category.id, poseKeys });
      setCategoryDeleteCandidate({ section, category, categoryIndex, poseKeys, preview, localPhotoCount });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Không thể kiểm tra dữ liệu chủ đề cần xóa.");
    }
  };

  const confirmCategoryDeletion = async () => {
    if (!categoryDeleteCandidate) return;
    const { section, category, categoryIndex, poseKeys } = categoryDeleteCandidate;
    setIsDeletingCategory(true);
    setCategoryDeleteError("");
    try {
      await deleteCategoryFromCloud({ section, categoryId: category.id, poseKeys });
      await deletePhotosForPoses(poseKeys);
      purgeLocalRecordsForTopic(section, category.id, poseKeys);

      if (section === "kyyeu") {
        setKyyeuData((categories) => categories.filter((item) => item.id !== category.id));
        setActiveKyyeuCatIdx((index) => Math.max(0, Math.min(index, categoryIndex - 1)));
      } else {
        setCanhanData((categories) => categories.filter((item) => item.id !== category.id));
        setActiveCanhanCatIdx((index) => Math.max(0, Math.min(index, categoryIndex - 1)));
      }
      const parsedDeleted = safeParseLocalStorageJson<unknown>("posing_deleted_categories", []);
      const deleted = Array.isArray(parsedDeleted)
        ? (parsedDeleted as Array<{ section: string; categoryId: string; poseKeys: string[] }>)
        : [];
      const existingDeletion = deleted.find((item) => item.section === section && item.categoryId === category.id);
      if (existingDeletion) existingDeletion.poseKeys = [...new Set([...(existingDeletion.poseKeys || []), ...poseKeys])];
      else deleted.push({ section, categoryId: category.id, poseKeys });
      safeSetLocalStorage("posing_deleted_categories", JSON.stringify(deleted));

      const keySet = new Set(poseKeys);
      for (const poseKey of poseKeys) safeRemoveLocalStorage(`done-${poseKey}`);
      const updatedViews = readRecentPoseViews().filter((item) => !keySet.has(item.poseKey));
      safeSetLocalStorage(RECENT_VIEW_KEY, JSON.stringify(updatedViews));
      setRecentPoseViews(updatedViews);
      setIsCategoryDetailOpen(false);
      setCategoryDeleteCandidate(null);
      setDoneVersion((version) => version + 1);
      await refreshPhotoCounts();
    } catch (error) {
      setCategoryDeleteError(error instanceof Error ? error.message : "Không thể xóa chủ đề. Hãy thử lại.");
    } finally {
      setIsDeletingCategory(false);
    }
  };

  const returnToHome = () => {
    if (currentSectionRef.current !== "home") {
      const historyState = window.history.state as { posingArtSection?: SectionType } | null;
      if (historyState?.posingArtSection) {
        window.history.back();
      } else {
        setCurrentSection("home");
      }
    }
    setIsCategoryDetailOpen(false);
    setSearchQuery("");
    setFilterStatus("all");
  };

  return (
    <Suspense fallback={null}>
    <div className="min-h-screen bg-[#fcfbfa] dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 flex flex-col font-sans transition-colors duration-200">
      {/* Top Header with Online/Offline indicator */}
      <Header
        title={
          currentSection === "home"
            ? "POSING ART"
            : currentSection === "kyyeu"
            ? sectionNames.kyyeu.toLocaleUpperCase("vi-VN")
            : currentSection === "canhan"
            ? sectionNames.canhan.toLocaleUpperCase("vi-VN")
            : "BÍ Ý TƯỞNG?"
        }
        subtitle={
          currentSection === "home"
            ? "Sổ Tay Tạo Dáng & Nhiếp Ảnh Thực Tế"
            : currentSection === "kyyeu"
            ? "Yearbook Photography Lookbook"
            : currentSection === "canhan"
            ? "Visual Idea Library & Thư Viện Ý Tưởng Concept Thực Chiến"
            : "Trợ Lý Sáng Tạo 3 Siêu AI: ChatGPT • Gemini • Claude"
        }
        showBack={currentSection !== "home"}
        showProgressAndFilters={false}
        onBackToHome={returnToHome}
        completedCount={
          currentSection === "kyyeu"
            ? stats.kyyeuCompleted
            : currentSection === "canhan"
            ? stats.canhanCompleted
            : stats.totalCompleted
        }
        totalCount={
          currentSection === "kyyeu"
            ? stats.kyyeuTotal
            : currentSection === "canhan"
            ? stats.canhanTotal
            : stats.totalPoses
        }
        filterStatus={filterStatus}
        onFilterChange={setFilterStatus}
        onOpenBackup={() => setShowBackupModal(true)}
        onOpenInstallGuide={() => setShowInstallModal(true)}
        onOpenSettings={() => setShowPersonalModal(true)}
        onOpenPersonal={() => setShowPersonalModal(true)}
        onResetSession={handleResetSession}
        themePreference={themePreference}
        onCycleTheme={handleCycleTheme}
        isWakingServer={isWakingServer}
      />

      {isOffline && (
        <div role="status" className="flex items-center justify-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-900 dark:border-amber-900 dark:bg-amber-950/70 dark:text-amber-200">
          <WifiOff className="h-4 w-4" /> Đang xem bản offline
        </div>
      )}

      {storageQuotaWarning && (
        <div role="alert" className="flex flex-wrap items-center justify-center gap-2 border-b border-rose-300 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-900 dark:border-rose-900 dark:bg-rose-950/70 dark:text-rose-200">
          <span>Bộ nhớ trình duyệt gần đầy — nên sao lưu dữ liệu ngay.</span>
          <button
            type="button"
            onClick={() => setShowBackupModal(true)}
            className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-500"
          >
            Sao lưu ngay
          </button>
          <button
            type="button"
            aria-label="Đóng cảnh báo dung lượng"
            onClick={() => setStorageQuotaWarning(false)}
            className="rounded-full p-1 text-rose-700 hover:bg-rose-200/60 dark:text-rose-300 dark:hover:bg-rose-900/60"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-2xl w-full mx-auto p-4 sm:p-5 pb-24">
        {(currentSection === "kyyeu" || currentSection === "canhan") && isCategoryDetailOpen && currentCategory && (
          <div className="mb-4 space-y-2.5">
            {/* Search input (accent-insensitive Vietnamese) */}
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Tìm dáng, ghi chú hoặc chuyển nhanh danh mục (không cần dấu)..."
                className="w-full pl-10 pr-12 py-2.5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 outline-none focus:border-amber-500 shadow-sm transition-all"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                >
                  Xóa
                </button>
              )}
            </div>

            {/* Quick-switch category suggestions */}
            {otherMatchingCategories.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-zinc-500">Chuyển nhanh:</span>
                {otherMatchingCategories.map(({ section, category, categoryIndex }) => (
                  <button
                    key={`${section}-${category.id}`}
                    type="button"
                    onClick={() => openLibraryCategory(section, categoryIndex)}
                    className="shrink-0 rounded-full border border-amber-300/70 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                  >
                    {category.label}
                  </button>
                ))}
              </div>
            )}

            {/* Compact header strip with back, title, offline download & edit cover button */}
            <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-2xl border border-zinc-200/80 bg-white px-3 py-2.5 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex min-w-0 flex-1 basis-44 items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsCategoryDetailOpen(false);
                    setSearchQuery("");
                  }}
                  className="min-h-9 shrink-0 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs font-bold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  ← {currentSection === "kyyeu" ? "Danh mục" : "Chủ đề"}
                </button>
                {currentCategory.coverImage && (
                  <img
                    src={currentCategory.coverImage}
                    alt=""
                    className="h-9 w-9 shrink-0 rounded-xl object-cover border border-zinc-200 dark:border-zinc-700"
                    loading="lazy"
                    decoding="async"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-sm sm:text-base font-black text-zinc-900 dark:text-zinc-100 leading-tight">
                    {currentCategory.label}
                  </h2>
                  {currentCategory.description && (
                    <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                      {currentCategory.description}
                    </p>
                  )}
                </div>
              </div>
              <div className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">
                {currentCategoryCloudPhotoIds.length > 0 && (
                  <button
                    type="button"
                    disabled={isOffline || isDownloadingCategoryOffline || isCurrentCategoryOfflineComplete}
                    onClick={() => void handleDownloadCategoryForOffline()}
                    title={
                      isCurrentCategoryOfflineComplete
                        ? "Danh mục đã lưu đủ ảnh offline trên thiết bị"
                        : isOffline
                        ? "Cần kết nối mạng để tải ảnh offline"
                        : "Tải toàn bộ ảnh danh mục này vào máy để xem offline"
                    }
                    className={`inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-bold transition-colors disabled:opacity-70 ${
                      isCurrentCategoryOfflineComplete
                        ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                        : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-amber-400 hover:text-amber-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    }`}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      {isDownloadingCategoryOffline && offlineDownloadProgress
                        ? `Đang tải ${offlineDownloadProgress.done}/${offlineDownloadProgress.total}...`
                        : isCurrentCategoryOfflineComplete
                        ? "✓ Đủ offline"
                        : `Tải offline (${currentCategoryOfflineReadyCount}/${currentCategoryCloudPhotoIds.length})`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveEditCover({
                      type: "category",
                      categoryId: currentCategory.id,
                      title: `Ảnh Đại Diện: ${currentCategory.label}`,
                      subtitle: "Chỉnh sửa ảnh đại diện cho toàn bộ danh mục này",
                      currentImage: currentCategory.coverImage,
                    });
                  }}
                  title="Chỉnh sửa ảnh đại diện danh mục"
                  aria-label="Đổi ảnh đại diện danh mục"
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 text-[11px] font-bold text-zinc-700 hover:border-amber-400 hover:text-amber-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Đổi bìa</span>
                </button>
              </div>
            </div>

            {/* Clean wrapping toolbar: Add photo, AI Auto-Tag, Quick Tag, Random, Inspiration, QR */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openCategoryGallery}
                title="Thêm ảnh mới vào danh mục (chọn nhiều ảnh, kéo thả hoặc dán)"
                className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl bg-amber-500 px-3 text-xs font-extrabold text-zinc-950 shadow-2xs transition-colors hover:bg-amber-400 active:scale-95"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Thêm ảnh</span>
              </button>

              {untaggedGalleryItems.length > 0 && (
                <button
                  type="button"
                  disabled={!isOnline || isAutoTaggingCategory || isAutoTaggingLibrary}
                  onClick={() => void handleAutoTagCategory()}
                  title={
                    !isOnline
                      ? "Cần kết nối mạng để AI tự gắn tag"
                      : "AI tự động phân tích & gắn Smart Tag cho toàn bộ ảnh chưa có tag trong danh mục"
                  }
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-3 text-xs font-bold text-white shadow-2xs transition-all hover:from-violet-500 hover:to-indigo-500 active:scale-95 disabled:opacity-60 dark:from-violet-600 dark:to-indigo-500 dark:hover:from-violet-500 dark:hover:to-indigo-400"
                >
                  <Sparkles className={`h-3.5 w-3.5 ${isAutoTaggingCategory ? "animate-spin" : ""}`} />
                  <span>
                    {isAutoTaggingCategory && autoTagProgress
                      ? `Đang quét ${autoTagProgress.done}/${autoTagProgress.total}...`
                      : `AI gắn tag (${untaggedGalleryItems.length})`}
                  </span>
                </button>
              )}

              {allGalleryViewerItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleBatchTagMode}
                  aria-pressed={isBatchTagMode}
                  className={`inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition-colors ${
                    isBatchTagMode
                      ? "border-amber-500 bg-amber-500 text-zinc-950 shadow-2xs"
                      : "border-zinc-200 bg-white text-zinc-700 hover:border-amber-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                  }`}
                >
                  <Tag className="h-3.5 w-3.5" />
                  <span>Gắn tag nhanh</span>
                </button>
              )}

              {galleryViewerItems.length > 0 && (
                <button
                  type="button"
                  onClick={openRandomGalleryImage}
                  title="Quay ảnh ngẫu nhiên trong danh mục"
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-violet-200 bg-violet-50 px-2.5 text-xs font-bold text-violet-700 transition-colors hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-200"
                >
                  <Dices className="h-3.5 w-3.5" />
                  <span>Quay ảnh</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowInspirationDrawer((open) => !open)}
                aria-expanded={showInspirationDrawer}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition-colors ${
                  showInspirationDrawer
                    ? "border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                    : "border-zinc-200 bg-white text-zinc-700 hover:border-amber-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                }`}
              >
                <span>Cảm hứng</span>
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showInspirationDrawer ? "rotate-180" : ""}`} />
              </button>

              {currentCategoryIsPublic && (
                <button
                  type="button"
                  disabled={isCreatingQr}
                  onClick={() => void createCategoryQr(currentSection as "kyyeu" | "canhan", currentCategory.id, currentCategory.label)}
                  title="Tạo mã QR chia sẻ danh mục công khai"
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-zinc-200 bg-white px-2.5 text-xs font-bold text-zinc-700 transition-colors hover:border-amber-400 disabled:opacity-60 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>{isCreatingQr ? "Đang tạo…" : "Mã QR"}</span>
                </button>
              )}
            </div>

            {isAutoTaggingCategory && autoTagProgress && (
              <div
                role="status"
                className="rounded-2xl border border-violet-200 bg-violet-50/90 px-3 py-2 text-xs font-semibold text-violet-800 dark:border-violet-800/70 dark:bg-violet-950/50 dark:text-violet-200"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 animate-pulse text-violet-600 dark:text-violet-400" />
                    <span className="truncate">
                      AI đang quét {autoTagProgress.done}/{autoTagProgress.total} ảnh (4 ảnh/lần)...
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => autoTagAbortRef.current?.abort()}
                    className="shrink-0 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-bold text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:bg-zinc-900 dark:text-rose-300"
                  >
                    Dừng
                  </button>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-violet-200/80 dark:bg-violet-900/60">
                  <div
                    className="h-full rounded-full bg-violet-600 transition-all duration-200 dark:bg-violet-400"
                    style={{
                      width: `${Math.round((autoTagProgress.done / Math.max(1, autoTagProgress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {!isAutoTaggingCategory && autoTagNotice && (
              <div
                role="status"
                className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-xs font-semibold ${
                  autoTagNotice.isWarning
                    ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200"
                }`}
              >
                <span>{autoTagNotice.text}</span>
                <button
                  type="button"
                  onClick={() => setAutoTagNotice(null)}
                  aria-label="Đóng thông báo AI gắn tag"
                  className="rounded-full p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {!activePoseModal && backgroundAutoTagToast && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-2xl border border-violet-200 bg-violet-50/90 px-3 py-2 text-xs font-semibold text-violet-800 dark:border-violet-800/70 dark:bg-violet-950/50 dark:text-violet-200"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0 animate-pulse text-violet-600 dark:text-violet-400" />
                <span>
                  AI đang tự gắn tag ảnh mới ({Math.min(backgroundAutoTagToast.done + 1, backgroundAutoTagToast.total)}/{backgroundAutoTagToast.total})...
                </span>
              </div>
            )}

            {/* Collapsible InspirationBar drawer */}
            {showInspirationDrawer && (
              <InspirationBar
                key={currentCategory.id}
                categoryId={currentCategory.id}
                categoryLabel={currentCategory.label}
                categoryDescription={currentCategory.description}
                poseTitles={[]}
              />
            )}

            {/* Multi-Session Shotlist bar + Shotlist & Captured quick filter bar */}
            {allGalleryViewerItems.length > 0 && (
              <div className="space-y-2 pt-0.5">
                {activeShotlistSession && (
                  <div className="rounded-2xl border border-zinc-200/80 bg-white px-3 py-2 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900">
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Chọn buổi chụp Shotlist"
                        value={activeShotlistSession.id}
                        onChange={(event) => handleSwitchShotlistSession(event.target.value)}
                        className="min-w-0 flex-1 truncate rounded-xl border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-bold text-zinc-800 outline-none focus:border-amber-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      >
                        {shotlistSessions.map((session) => (
                          <option key={session.id} value={session.id}>
                            {session.name}{session.shootDate ? ` (${session.shootDate})` : ""}
                          </option>
                        ))}
                      </select>
                      <span
                        title={
                          activeShotlistSession.itemKeys.length > 0
                            ? `Đã chụp ${activeSessionShotlistCapturedCount}/${activeShotlistSession.itemKeys.length} dáng trong Shotlist`
                            : `Đã chụp ${capturedKeys.size} dáng`
                        }
                        className="shrink-0 whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                      >
                        {activeShotlistSession.itemKeys.length > 0
                          ? `${activeSessionShotlistCapturedCount}/${activeShotlistSession.itemKeys.length}`
                          : `✓ ${capturedKeys.size}`}
                      </span>
                      <button
                        type="button"
                        disabled={isCreatingShotlistQr}
                        onClick={() => void handleShareActiveShotlistQr()}
                        title="Tạo mã QR chia sẻ Shotlist buổi chụp này cho khách/mẫu"
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-amber-500 px-2.5 py-1 text-[11px] font-extrabold text-zinc-950 hover:bg-amber-400 disabled:opacity-60"
                      >
                        <QrCode className="h-3 w-3" />
                        <span>{isCreatingShotlistQr ? "Đang tạo..." : "QR Khách"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowShotlistActionsMenu((open) => !open)}
                        aria-expanded={showShotlistActionsMenu}
                        aria-label="Quản lý buổi chụp Shotlist"
                        title="Quản lý buổi chụp"
                        className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                          showShotlistActionsMenu
                            ? "border-amber-400 bg-amber-50 text-amber-700 dark:border-amber-500/60 dark:bg-amber-950/40 dark:text-amber-300"
                            : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-amber-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                        }`}
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {showShotlistActionsMenu && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-1.5 dark:border-zinc-800">
                        <button
                          type="button"
                          onClick={() => {
                            setShowShotlistActionsMenu(false);
                            handleCreateShotlistSession();
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-bold text-zinc-700 hover:border-amber-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                        >
                          <Plus className="h-3 w-3" />
                          <span>Buổi mới</span>
                        </button>
                        {capturedKeys.size > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowShotlistActionsMenu(false);
                              handleResetCapturedOnly();
                            }}
                            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Reset buổi chụp</span>
                          </button>
                        )}
                        {shotlistSessions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowShotlistActionsMenu(false);
                              handleDeleteActiveShotlistSession();
                            }}
                            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-bold text-rose-600 hover:border-rose-300 hover:bg-rose-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-rose-300 dark:hover:bg-rose-950/50"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Xóa buổi</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {([
                    { id: "all", label: `Tất cả (${allGalleryViewerItems.length})` },
                    { id: "shotlist", label: `Shotlist (${categoryShotlistCount})` },
                    { id: "uncaptured", label: "Chưa chụp" },
                    { id: "captured", label: `Đã chụp (${categoryCapturedCount})` },
                  ] as const).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setGalleryFilter(tab.id)}
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                        galleryFilter === tab.id
                          ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                          : "border border-zinc-200 bg-white text-zinc-600 hover:border-amber-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowTagFilterBar((open) => !open)}
                    aria-expanded={showTagFilterBar || selectedTags.length > 0}
                    aria-label="Lọc theo Smart Tag"
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      selectedTags.length > 0
                        ? "bg-amber-500 text-zinc-950 shadow-2xs"
                        : showTagFilterBar
                        ? "border border-amber-400 bg-amber-50 text-amber-700 dark:border-amber-500/60 dark:bg-amber-950/40 dark:text-amber-300"
                        : "border border-zinc-200 bg-white text-zinc-600 hover:border-amber-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                    }`}
                  >
                    <Tag className="h-3 w-3" />
                    <span>{selectedTags.length > 0 ? `Tag (${selectedTags.length})` : "Tag"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={toggleGridCols}
                    title="Đổi lưới 2/3 cột"
                    aria-label="Đổi lưới 2/3 cột"
                    aria-pressed={gridCols === 3}
                    className="ml-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-600 transition-colors hover:border-amber-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                  >
                    {gridCols === 3 ? (
                      <Grid3x3 className="h-3.5 w-3.5 text-amber-500" />
                    ) : (
                      <LayoutGrid className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                {/* Collapsible Smart Tags horizontal chip filter bar */}
                {(showTagFilterBar || selectedTags.length > 0) && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      <Tag className="h-3 w-3 text-amber-500" />
                      <span>Tag:</span>
                    </span>
                    {selectedTags.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedTags([])}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300"
                      >
                        <X className="h-3 w-3" />
                        <span>Xóa ({selectedTags.length})</span>
                      </button>
                    )}
                    {ALL_POSE_TAGS.map((tag) => {
                      const active = selectedTags.includes(tag.id);
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          onClick={() =>
                            setSelectedTags((prev) =>
                              prev.includes(tag.id)
                                ? prev.filter((id) => id !== tag.id)
                                : [...prev, tag.id],
                            )
                          }
                          aria-pressed={active}
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold transition-colors ${
                            active
                              ? "bg-amber-500 text-zinc-950 shadow-2xs"
                              : "border border-zinc-200 bg-white text-zinc-600 hover:border-amber-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                          }`}
                        >
                          {tag.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* VIEW 1: HOME */}
        {currentSection === "home" && (
          <div className="space-y-4 sm:space-y-5">
            {/* Elegant Subheader */}
            <motion.div
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="flex items-center justify-between px-1 pt-1"
            >
              <div>
                <h1 className="text-xl sm:text-2xl font-black tracking-tight text-zinc-900 dark:text-zinc-50">
                  Khám Phá Thư Viện Ảnh
                </h1>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Ảnh tham khảo theo danh mục, kèm trợ lý AI hỗ trợ buổi chụp
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setActiveAdvisorModal({ pose: null, categoryName: "Tất cả" })}
                  className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs active:scale-95 transition-all"
                  title="Mở AI Cố Vấn Tạo Dáng"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">AI Cố Vấn</span>
                </button>
              </div>
            </motion.div>

            <HomeLibraryTools
              kyyeuCategories={kyyeuData}
              canhanCategories={canhanData}
              onOpenCategory={openLibraryCategory}
              onOpenCategoryPhoto={openLibraryCategoryPhoto}
            />

            {(untaggedLibraryItems.length > 0 || isAutoTaggingLibrary || libraryAutoTagNotice) && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-violet-200/80 bg-gradient-to-r from-violet-50/90 via-indigo-50/80 to-white px-3 py-2.5 shadow-2xs dark:border-violet-800/60 dark:from-violet-950/40 dark:via-indigo-950/30 dark:to-zinc-900">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-extrabold text-zinc-900 dark:text-zinc-100">
                      {isAutoTaggingLibrary && libraryAutoTagProgress
                        ? `Đang quét ${libraryAutoTagProgress.done}/${libraryAutoTagProgress.total} ảnh`
                        : untaggedLibraryItems.length > 0
                        ? `Còn ${untaggedLibraryItems.length} ảnh chưa có Smart Tag`
                        : "Thư viện đã được gắn Smart Tag"}
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      Quét 1 lần toàn bộ Kỷ Yếu &amp; Concept (4 ảnh/lần) để lọc nhanh theo Smart Tag
                    </p>
                  </div>

                  {untaggedLibraryItems.length > 0 && (
                    <button
                      type="button"
                      disabled={!isOnline || isAutoTaggingLibrary || isAutoTaggingCategory}
                      onClick={() => void handleAutoTagLibrary()}
                      title={
                        !isOnline
                          ? "Cần kết nối mạng để AI quét toàn bộ thư viện"
                          : "AI tự động phân tích & gắn Smart Tag cho toàn bộ ảnh chưa có tag trong thư viện"
                      }
                      className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-3.5 text-xs font-extrabold text-white shadow-xs transition-all hover:from-violet-500 hover:to-indigo-500 active:scale-95 disabled:opacity-60"
                    >
                      <Sparkles className={`h-3.5 w-3.5 ${isAutoTaggingLibrary ? "animate-spin" : ""}`} />
                      <span>
                        {isAutoTaggingLibrary && libraryAutoTagProgress
                          ? `Đang quét ${libraryAutoTagProgress.done}/${libraryAutoTagProgress.total}...`
                          : `AI gắn tag tất cả (${untaggedLibraryItems.length})`}
                      </span>
                    </button>
                  )}
                </div>

                {isAutoTaggingLibrary && libraryAutoTagProgress && (
                  <div
                    role="status"
                    className="rounded-2xl border border-violet-200 bg-violet-50/90 px-3 py-2.5 text-xs font-semibold text-violet-800 dark:border-violet-800/70 dark:bg-violet-950/50 dark:text-violet-200"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 shrink-0 animate-pulse text-violet-600 dark:text-violet-400" />
                        <span className="truncate">
                          AI đang quét toàn thư viện: {libraryAutoTagProgress.done}/{libraryAutoTagProgress.total} ảnh (4 ảnh/lần)...
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => libraryAutoTagAbortRef.current?.abort()}
                        className="shrink-0 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-bold text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:bg-zinc-900 dark:text-rose-300"
                      >
                        Dừng
                      </button>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-violet-200/80 dark:bg-violet-900/60">
                      <div
                        className="h-full rounded-full bg-violet-600 transition-all duration-200 dark:bg-violet-400"
                        style={{
                          width: `${Math.round((libraryAutoTagProgress.done / Math.max(1, libraryAutoTagProgress.total)) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {!isAutoTaggingLibrary && libraryAutoTagNotice && (
                  <div
                    role="status"
                    className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-xs font-semibold ${
                      libraryAutoTagNotice.isWarning
                        ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200"
                        : "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200"
                    }`}
                  >
                    <span>{libraryAutoTagNotice.text}</span>
                    <button
                      type="button"
                      onClick={() => setLibraryAutoTagNotice(null)}
                      aria-label="Đóng thông báo AI quét toàn thư viện"
                      className="rounded-full p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {quickAccessCategories.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                    <Pin className="w-3 h-3 text-amber-500" />
                    Truy cập nhanh (Ghim &amp; Gần đây)
                  </span>
                  {pinnedOfflineTargets.length > 0 && (
                    <button
                      type="button"
                      disabled={isOffline || isDownloadingPinnedOffline}
                      onClick={() => void handleDownloadPinnedOffline()}
                      title={
                        isOffline
                          ? "Cần kết nối mạng để tải ảnh offline"
                          : "Tải offline toàn bộ ảnh của các chủ đề đã ghim"
                      }
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors disabled:opacity-60 ${
                        pinnedOfflineResult && !pinnedOfflineResult.aborted && pinnedOfflineResult.failed === 0
                          ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : pinnedOfflineResult && (pinnedOfflineResult.aborted || pinnedOfflineResult.failed > 0)
                          ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                          : "border-zinc-200 bg-white text-zinc-700 hover:border-amber-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                      }`}
                    >
                      <Download className="h-3 w-3" />
                      <span>
                        {isDownloadingPinnedOffline && pinnedOfflineProgress
                          ? `Đang tải ${pinnedOfflineProgress.done}/${pinnedOfflineProgress.total} ảnh...`
                          : pinnedOfflineResult && !pinnedOfflineResult.aborted && pinnedOfflineResult.failed === 0
                          ? "✓ Đã tải xong offline"
                          : pinnedOfflineResult && (pinnedOfflineResult.aborted || pinnedOfflineResult.failed > 0)
                          ? `Thử lại (${pinnedOfflineTargets.length} đã ghim)`
                          : `Tải offline (${pinnedOfflineTargets.length} đã ghim)`}
                      </span>
                    </button>
                  )}
                </div>
                {pinnedOfflineResult && (pinnedOfflineResult.aborted || pinnedOfflineResult.failed > 0) && (
                  <p role="status" className="px-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    {pinnedOfflineResult.failed > 0
                      ? `Đã tải ${pinnedOfflineResult.downloaded} ảnh, ${pinnedOfflineResult.failed} ảnh lỗi — thử lại khi mạng ổn định`
                      : `Đã tải ${pinnedOfflineResult.downloaded} ảnh trước khi mất mạng — thử lại khi mạng ổn định`}
                  </p>
                )}
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                  {quickAccessCategories.map(({ section, category, originalIdx, key, isPinned }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => openLibraryCategory(section, originalIdx)}
                      className={`shrink-0 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold border transition-all active:scale-95 cursor-pointer ${
                        isPinned
                          ? "bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-500/25"
                          : "bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 hover:border-amber-400"
                      }`}
                    >
                      {isPinned ? (
                        <Pin className="w-3 h-3 text-amber-500 fill-current shrink-0" />
                      ) : (
                        <Clock className="w-3 h-3 text-zinc-400 shrink-0" />
                      )}
                      <span className="max-w-[140px] truncate">{category.label}</span>
                      <span className="text-[10px] font-semibold opacity-60">
                        {section === "kyyeu" ? "Kỷ yếu" : "Concept"}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 2 Main Big Cards with PENCIL ICON BUTTONS */}
            <div className="grid gap-4 sm:gap-5">
              {/* Card 1: KỶ YẾU */}
              <motion.div
                initial="hidden"
                whileInView="visible"
                viewport={{ once: true, amount: 0.15, margin: "0px 0px -40px 0px" }}
                custom={0}
                variants={homeCardVariants}
                whileHover={{ y: -4, transition: { duration: 0.25, ease: "easeOut" } }}
                whileTap={{ scale: 0.99 }}
                onClick={() => {
                  setCurrentSection("kyyeu");
                  setIsCategoryDetailOpen(false);
                  window.scrollTo(0, 0);
                }}
                className="group relative h-60 sm:h-72 rounded-3xl overflow-hidden cursor-pointer shadow-md hover:shadow-2xl border border-zinc-200/80 dark:border-zinc-800 card-hover-glow"
              >
                <OfflineImage
                  src={effectiveKyyeuCover}
                  alt="Kỷ yếu"
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                  wrapperClassName="absolute inset-0"
                  fallback={
                    <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-amber-950/90 via-zinc-900 to-zinc-950">
                      <Camera className="h-12 w-12 text-white/15" />
                    </div>
                  }
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />

                <SectionCoverActionsMenu
                  sectionLabel="Kỷ Yếu"
                  onChangeCover={() => setActiveEditCover({
                    type: "section",
                    sectionKey: "kyyeu",
                    title: "Ảnh Đại Diện: KỶ YẾU",
                    subtitle: "Thay đổi ảnh bìa hiển thị ngoài trang chủ",
                    currentImage: effectiveKyyeuCover,
                  })}
                  onRename={isAdminSessionVerified ? () => promptRenameSection("kyyeu") : undefined}
                />

                <div className="absolute top-4 right-4 bg-black/40 backdrop-blur-md text-white text-xs font-bold px-3 py-1 rounded-full border border-white/20">
                  {stats.kyyeuTotal === 0 && isInitialCloudSyncing && !isOffline ? "Đang tải..." : `${stats.kyyeuTotal} ảnh`}
                </div>

                <div className="absolute bottom-0 left-0 right-0 p-5 text-white flex items-end justify-between">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-widest text-amber-300 opacity-90">
                      PHẦN 1 • {kyyeuData.length} DANH MỤC
                    </span>
                    <h2 className="text-2xl font-black tracking-tight text-white mt-0.5">
                      {sectionNames.kyyeu.toLocaleUpperCase("vi-VN")}
                    </h2>
                    <p className="text-xs text-white/80 mt-1 line-clamp-1">
                      Đơn Nữ, Đôi Bạn Thân, Áo Dài, Áo Cử Nhân, Đồng Phục, Hậu Trường
                    </p>
                  </div>

                  <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white group-hover:translate-x-1 transition-transform">
                    <ChevronRight className="w-5 h-5" />
                  </div>
                </div>
              </motion.div>

              {/* Card 2: CONCEPT CÁ NHÂN */}
              <motion.div
                initial="hidden"
                whileInView="visible"
                viewport={{ once: true, amount: 0.15, margin: "0px 0px -40px 0px" }}
                custom={1}
                variants={homeCardVariants}
                whileHover={{ y: -4, transition: { duration: 0.25, ease: "easeOut" } }}
                whileTap={{ scale: 0.99 }}
                onClick={() => {
                  setCurrentSection("canhan");
                  setIsCategoryDetailOpen(false);
                  window.scrollTo(0, 0);
                }}
                className="group relative h-60 sm:h-72 rounded-3xl overflow-hidden cursor-pointer shadow-md hover:shadow-2xl border border-zinc-200/80 dark:border-zinc-800 card-hover-glow"
              >
                <OfflineImage
                  src={effectiveCanhanCover}
                  alt="Cá nhân"
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                  wrapperClassName="absolute inset-0"
                  fallback={
                    <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-emerald-950/90 via-zinc-900 to-zinc-950">
                      <Camera className="h-12 w-12 text-white/15" />
                    </div>
                  }
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />

                <SectionCoverActionsMenu
                  sectionLabel="Concept Cá Nhân"
                  onChangeCover={() => setActiveEditCover({
                    type: "section",
                    sectionKey: "canhan",
                    title: "Ảnh Đại Diện: CONCEPT CÁ NHÂN",
                    subtitle: "Thay đổi ảnh bìa hiển thị ngoài trang chủ",
                    currentImage: effectiveCanhanCover,
                  })}
                  onRename={isAdminSessionVerified ? () => promptRenameSection("canhan") : undefined}
                />

                <div className="absolute top-4 right-4 bg-black/40 backdrop-blur-md text-white text-xs font-bold px-3 py-1 rounded-full border border-white/20">
                  {stats.canhanTotal === 0 && isInitialCloudSyncing && !isOffline ? "Đang tải..." : `${stats.canhanTotal} ảnh`}
                </div>

                <div className="absolute bottom-0 left-0 right-0 p-5 text-white flex items-end justify-between">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-widest text-emerald-300 opacity-90">
                      PHẦN 2 • THƯ VIỆN BỐI CẢNH & CONCEPT
                    </span>
                    <h2 className="text-2xl font-black tracking-tight text-white mt-0.5">
                      {sectionNames.canhan.toLocaleUpperCase("vi-VN")}
                    </h2>
                    <p className="text-xs text-white/80 mt-1 line-clamp-1">
                      Sân Vườn, Đường Phố, Quán Cafe, Sân Thượng, Rừng Thông, Studio, Bờ Biển
                    </p>
                  </div>

                  <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white group-hover:translate-x-1 transition-transform">
                    <ChevronRight className="w-5 h-5" />
                  </div>
                </div>
              </motion.div>

              {/* Card 3: PHẦN 3 • BẠN ĐANG BÍ Ý TƯỞNG? */}
              <motion.div
                initial="hidden"
                whileInView="visible"
                viewport={{ once: true, amount: 0.15, margin: "0px 0px -40px 0px" }}
                custom={2}
                variants={homeCardVariants}
                whileHover={{ y: -4, transition: { duration: 0.25, ease: "easeOut" } }}
                whileTap={{ scale: 0.99 }}
                onClick={() => {
                  setCurrentSection("idea-ai");
                  window.scrollTo(0, 0);
                }}
                className="group relative rounded-3xl overflow-hidden cursor-pointer shadow-md hover:shadow-2xl border border-zinc-200/80 dark:border-zinc-800 bg-gradient-to-br from-zinc-900 via-zinc-900 to-zinc-950 text-white p-5 sm:p-6 card-hover-glow"
              >
                {/* Subtle soft backdrop glow */}
                <div className="absolute top-0 right-0 w-72 h-72 bg-gradient-to-br from-[#10A37F]/15 via-[#8E75FF]/15 to-[#D97706]/15 rounded-full blur-3xl pointer-events-none" />

                <div className="relative z-10 flex flex-col justify-between h-full min-h-[160px]">
                  {/* Top Row: Part label & 3 AI Logos */}
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-widest text-amber-300 opacity-90">
                        PHẦN 3 • TRỢ LÝ SÁNG TẠO 3 SIÊU AI
                      </span>
                      <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white mt-1">
                        BẠN ĐANG BÍ Ý TƯỞNG?
                      </h2>
                      <p className="text-xs text-zinc-300 mt-1 max-w-sm">
                        Kết nối trực tiếp 3 mô hình ChatGPT, Gemini & Claude • Nhập Chat, Giọng Nói & Gửi Ảnh Mẫu.
                      </p>
                    </div>

                    {/* 3 Model Icons in pill */}
                    <div className="flex items-center -space-x-1.5 bg-white/10 backdrop-blur-md p-1.5 rounded-2xl border border-white/15 flex-shrink-0 shadow-sm">
                      {/* ChatGPT Logo */}
                      <div
                        className="w-8 h-8 rounded-xl bg-[#10A37F] text-white flex items-center justify-center shadow-xs"
                        title="ChatGPT (OpenAI)"
                      >
                        <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                          <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1683a.071.071 0 0 1 .038.052v5.5826a4.5045 4.5045 0 0 1-4.4945 4.4947zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1683a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.8956zm16.0993 3.8558L12.5973 8.3829l2.02-1.1636a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.402-.6862zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L8.907 9.2298V6.8974a.0662.0662 0 0 1 .0331-.0615L13.9161 4.05a4.4992 4.4992 0 0 1 6.5347 4.6773zM10.8703 14.814l-2.9142-1.6843 2.9142-1.6843 2.9142 1.6843z" />
                        </svg>
                      </div>
                      {/* Gemini Logo */}
                      <div
                        className="w-8 h-8 rounded-xl bg-gradient-to-tr from-[#1B72E8] via-[#8E75FF] to-[#D96570] text-white flex items-center justify-center shadow-xs"
                        title="Gemini (Google)"
                      >
                        <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                          <path d="M12 0C12 6.627 6.627 12 0 12c6.627 0 12 5.373 12 12 0-6.627 5.373-12 12-12-6.627 0-12-5.373-12-12z" />
                        </svg>
                      </div>
                      {/* Claude Logo */}
                      <div
                        className="w-8 h-8 rounded-xl bg-[#D97706] text-white flex items-center justify-center shadow-xs"
                        title="Claude (Anthropic)"
                      >
                        <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                          <path d="M12 2l1.6 5.8 5.8-1.6-3 5.2 4.9 3.5-5.9 1.1.8 6-5.2-3-3.5 4.9-1.1-5.9-6 .8 3-5.2-4.9-3.5 5.9-1.1-.8-6 5.2 3z" />
                        </svg>
                      </div>
                    </div>
                  </div>

                  {/* Bottom Row: Feature pills & CTA */}
                  <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] font-medium px-2.5 py-1 rounded-xl bg-white/10 text-white/90 backdrop-blur-xs flex items-center gap-1">
                        <Send className="w-3 h-3 text-emerald-400" />
                        Nhập chat
                      </span>
                      <span className="text-[11px] font-medium px-2.5 py-1 rounded-xl bg-white/10 text-white/90 backdrop-blur-xs flex items-center gap-1">
                        <Mic className="w-3 h-3 text-rose-400" />
                        Giọng nói
                      </span>
                      <span className="text-[11px] font-medium px-2.5 py-1 rounded-xl bg-white/10 text-white/90 backdrop-blur-xs flex items-center gap-1">
                        <Camera className="w-3 h-3 text-blue-400" />
                        Gửi ảnh mẫu
                      </span>
                    </div>

                    <div className="inline-flex items-center gap-1 text-xs font-extrabold text-amber-300 group-hover:translate-x-1 transition-transform">
                      <span>Bắt đầu sáng tạo</span>
                      <ChevronRight className="w-4 h-4" />
                    </div>
                  </div>
                </div>
              </motion.div>

              {/* Thêm Ý Tưởng Concept Mới */}
              <motion.div
                initial="hidden"
                whileInView="visible"
                viewport={{ once: true, amount: 0.15, margin: "0px 0px -40px 0px" }}
                custom={3}
                variants={homeCardVariants}
                whileHover={{ y: -3, transition: { duration: 0.25, ease: "easeOut" } }}
                whileTap={{ scale: 0.99 }}
              >
                <AddIdeaCard
                  isHomeSection
                  title="Thêm Ý Tưởng Concept Mới"
                  subtitle="Tạo thêm danh mục ảnh tham khảo theo phong cách của bạn"
                  badgeText="+ Thêm concept mới"
                  onClick={() => {
                    setCustomModalConfig({ isOpen: true });
                  }}
                />
              </motion.div>
            </div>

            {/* Quick feature highlights */}
            <motion.div
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, amount: 0.15, margin: "0px 0px -30px 0px" }}
              custom={4}
              variants={homeCardVariants}
              className="grid grid-cols-2 gap-2.5 pt-2"
            >
              <motion.button
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => setActiveAdvisorModal({ pose: null, categoryName: "Tổng quan" })}
                className="p-3.5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-left hover:border-violet-400 transition-colors shadow-2xs cursor-pointer"
              >
                <div className="w-7 h-7 rounded-xl bg-violet-50 dark:bg-violet-950/50 text-violet-600 dark:text-violet-400 flex items-center justify-center mb-2">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="text-xs font-bold">AI Phân Tích</div>
                <p className="text-[10px] text-zinc-500">Sửa dáng hiện trường</p>
              </motion.button>

              <motion.button
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => setShowBackupModal(true)}
                className="p-3.5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-left hover:border-emerald-400 transition-colors shadow-2xs cursor-pointer"
              >
                <div className="w-7 h-7 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-2">
                  <BookOpen className="w-4 h-4" />
                </div>
                <div className="text-xs font-bold">Dùng Offline</div>
                <p className="text-[10px] text-zinc-500">100% không cần mạng</p>
              </motion.button>
            </motion.div>
          </div>
        )}

        {/* VIEW 2: PHẦN 3 • BẠN ĐANG BÍ Ý TƯỞNG? */}
        {currentSection === "idea-ai" && (
          <AIIdeaAssistantSection
            onBackToHome={returnToHome}
            onOpenAIAccountLogin={() => {
              setPersonalModalTab("ai");
              setShowPersonalModal(true);
            }}
          />
        )}

        {/* VIEW 3 & 4: PHẦN 1 • KỶ YẾU & PHẦN 2 • CONCEPT CÁ NHÂN */}
        {(currentSection === "kyyeu" || currentSection === "canhan") && (
          <div className="space-y-4 animate-fadeIn">
            {/* Current section and completion summary */}
            {!isCategoryDetailOpen && <div className="flex justify-end">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                  {currentSection === "kyyeu" ? `Phần 1 • ${sectionNames.kyyeu}` : `Phần 2 • ${sectionNames.canhan}`}
                </span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                  {currentSection === "kyyeu" ? `${stats.kyyeuTotal} ảnh` : `${stats.canhanTotal} ảnh`}
                </span>
              </div>
            </div>}

            {/* PHẦN 2 (CÁ NHÂN): CÁC MỤC CHỌN NHƯ NÀNG THƠ, CẢM XÚC, ... THEO DẠNG NGANG DỄ BẤM */}
            {currentSection === "canhan" && !isCategoryDetailOpen ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-black uppercase tracking-wider text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>CHỌN CONCEPT:</span>
                  </div>
                  <button
                    onClick={() => setCustomModalConfig({ isOpen: true })}
                    className="text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm concept</span>
                  </button>
                  {isAdminSessionVerified && (
                    <button
                      type="button"
                      disabled={isRepublishingCategories}
                      onClick={() => void handleRepublishCategories()}
                      title="Đẩy lại danh mục tùy chỉnh trên thiết bị này lên cloud"
                      className="text-[11px] font-bold text-sky-700 disabled:opacity-50 dark:text-sky-300"
                    >
                      <span className="inline-flex items-center gap-1"><CloudUpload className="h-3.5 w-3.5" />{isRepublishingCategories ? "Đang đẩy..." : "Đẩy lại cloud"}</span>
                    </button>
                  )}
                  {isAdminSessionVerified && (
                    <button type="button" disabled={isRecompressingPhotos} onClick={() => void handleRecompressPhotos()} title="Chạy thử mức tiết kiệm rồi xác nhận trước khi ghi ảnh đã nén" className="text-[11px] font-bold text-amber-700 disabled:opacity-50 dark:text-amber-300">
                      <span className="inline-flex items-center gap-1"><FileImage className="h-3.5 w-3.5" />{isRecompressingPhotos ? "Đang xử lý…" : "Nén ảnh cũ"}</span>
                    </button>
                  )}
                </div>

                {/* Vertical Concept Cards */}
                <div className="flex flex-col gap-2.5 pb-2 pt-0.5">
                  {sortedCanhanCategories.map((cat, idx) => {
                    const originalIdx = canhanData.findIndex((item) => item.id === cat.id);
                    const resolvedIdx = originalIdx >= 0 ? originalIdx : idx;
                    const isActive = resolvedIdx === activeCanhanCatIdx;
                    const priorityKey = makeCategoryPriorityKey("canhan", cat.id);
                    const isPinned = pinnedCategoryKeySet.has(priorityKey);
                    const isRecent = !isPinned && topRecentCategoryKeySet.has(priorityKey);
                    return (
                      <CategoryImageCard
                        key={cat.id || idx}
                        category={cat}
                        coverImage={cat.coverImage || getCategoryFirstImageUrl(cat)}
                        galleryImageCount={photoCounts[categoryGalleryKey("canhan", cat.id)] || 0}
                        offlineReadyCount={photoCounts[categoryGalleryKey("canhan", cat.id)] || 0}
                        isActive={isActive}
                        isPinned={isPinned}
                        isRecent={isRecent}
                        onTogglePin={() => handleTogglePinCategory("canhan", cat.id)}
                        isAdmin={isAdminSessionVerified && cat.id !== UNCATEGORIZED_CATEGORY_ID}
                        onDelete={() => void requestCategoryDeletion("canhan", cat, resolvedIdx)}
                        onRename={() => promptRenameCategory("canhan", cat)}
                        onChangeCover={() => setActiveEditCover({ type: "category", categoryId: cat.id, title: `Ảnh Đại Diện: ${cat.label}`, subtitle: "Chỉnh sửa ảnh đại diện cho toàn bộ danh mục này", currentImage: cat.coverImage })}
                        onShare={() => void shareLibraryItem(cat.label, `${(cat.images?.filter((image) => !image.photoId).length || 0) + (photoCounts[categoryGalleryKey("canhan", cat.id)] || 0)} ảnh trong ${sectionNames.canhan}.`)}
                        onDownload={() => void downloadCategoryPhotos("canhan", cat)}
                        onSelect={() => openLibraryCategory("canhan", resolvedIdx)}
                      />
                    );
                  })}

                  {/* Add New Concept Card */}
                  <button
                    type="button"
                    onClick={() => setCustomModalConfig({ isOpen: true })}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-amber-500 dark:hover:border-amber-400 bg-white/50 dark:bg-zinc-900/50 p-3 transition-all text-zinc-500 hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer"
                  >
                    <div className="w-8 h-8 rounded-full bg-amber-500/10 text-amber-600 flex items-center justify-center">
                      <Plus className="w-4 h-4 text-amber-500" />
                    </div>
                    <span className="text-xs font-bold leading-tight">+ Thêm Concept</span>
                  </button>
                </div>
              </div>
            ) : currentSection === "kyyeu" && !isCategoryDetailOpen ? (
              /* PHẦN 1 (KỶ YẾU): CATEGORY CARDS, MATCHING PHẦN 2 */
              <div className="flex flex-col gap-2.5 pb-2 pt-0.5">
                {isAdminSessionVerified && (
                  <div className="flex justify-end gap-3">
                    <button type="button" disabled={isRecompressingPhotos} onClick={() => void handleRecompressPhotos()} title="Chạy thử mức tiết kiệm rồi xác nhận trước khi ghi ảnh đã nén" className="rounded-lg px-2 py-1 text-[11px] font-bold text-amber-700 disabled:opacity-50 dark:text-amber-300">
                      <span className="inline-flex items-center gap-1"><FileImage className="h-3.5 w-3.5" />{isRecompressingPhotos ? "Đang xử lý…" : "Nén ảnh cũ"}</span>
                    </button>
                    <button type="button" disabled={isRepublishingCategories} onClick={() => void handleRepublishCategories()} title="Đẩy lại danh mục tùy chỉnh trên thiết bị này lên cloud" className="rounded-lg px-2 py-1 text-[11px] font-bold text-sky-700 disabled:opacity-50 dark:text-sky-300">
                      <span className="inline-flex items-center gap-1"><CloudUpload className="h-3.5 w-3.5" />{isRepublishingCategories ? "Đang đẩy..." : "Đẩy lại danh mục lên cloud"}</span>
                    </button>
                  </div>
                )}
                {sortedKyyeuCategories.map((cat, idx) => {
                  const originalIdx = kyyeuData.findIndex((item) => item.id === cat.id);
                  const resolvedIdx = originalIdx >= 0 ? originalIdx : idx;
                  const isActive = resolvedIdx === activeKyyeuCatIdx;
                  const priorityKey = makeCategoryPriorityKey("kyyeu", cat.id);
                  const isPinned = pinnedCategoryKeySet.has(priorityKey);
                  const isRecent = !isPinned && topRecentCategoryKeySet.has(priorityKey);
                  return (
                    <CategoryImageCard
                      key={cat.id || idx}
                      category={cat}
                      coverImage={cat.coverImage || getCategoryFirstImageUrl(cat)}
                      galleryImageCount={photoCounts[categoryGalleryKey("kyyeu", cat.id)] || 0}
                      offlineReadyCount={photoCounts[categoryGalleryKey("kyyeu", cat.id)] || 0}
                      isActive={isActive}
                      isPinned={isPinned}
                      isRecent={isRecent}
                      onTogglePin={() => handleTogglePinCategory("kyyeu", cat.id)}
                      isAdmin={isAdminSessionVerified && cat.id !== UNCATEGORIZED_CATEGORY_ID}
                      onDelete={() => void requestCategoryDeletion("kyyeu", cat, resolvedIdx)}
                      onRename={() => promptRenameCategory("kyyeu", cat)}
                      onChangeCover={() => setActiveEditCover({ type: "category", categoryId: cat.id, title: `Ảnh Đại Diện: ${cat.label}`, subtitle: "Chỉnh sửa ảnh đại diện cho toàn bộ danh mục này", currentImage: cat.coverImage })}
                      onShare={() => void shareLibraryItem(cat.label, `${(cat.images?.filter((image) => !image.photoId).length || 0) + (photoCounts[categoryGalleryKey("kyyeu", cat.id)] || 0)} ảnh trong ${sectionNames.kyyeu}.`)}
                      onDownload={() => void downloadCategoryPhotos("kyyeu", cat)}
                      onSelect={() => openLibraryCategory("kyyeu", resolvedIdx)}
                    />
                  );
                })}
                <button
                  type="button"
                  onClick={() => setCustomModalConfig({ isOpen: true })}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-amber-500 dark:hover:border-amber-400 bg-white/60 dark:bg-zinc-900/60 p-3 transition-all text-zinc-600 dark:text-zinc-300 hover:text-amber-600 dark:hover:text-amber-400"
                >
                  <span className="w-8 h-8 rounded-full bg-amber-500/10 text-amber-600 flex items-center justify-center">
                    <Plus className="w-4 h-4 text-amber-500" />
                  </span>
                  <span className="text-xs font-bold">Thêm danh mục Kỷ Yếu</span>
                </button>
              </div>
            ) : null}

            {/* Flat category photo gallery */}
            {isCategoryDetailOpen && galleryViewerItems.length > 0 ? (
              <div
                className={`grid pt-1 ${
                  gridCols === 3
                    ? "grid-cols-3 gap-2 sm:grid-cols-3 lg:grid-cols-4"
                    : "grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
                }`}
              >
                {galleryViewerItems.map((item, index) => (
                  <GalleryImageCard
                    key={item.key}
                    imageUrl={item.url}
                    label={currentCategory.label}
                    onOpen={() => setGalleryLightboxIndex(index)}
                    similarImageUrl={item.similarImageUrl}
                    isInShotlist={shotlistKeys.has(item.stableKey)}
                    isCaptured={capturedKeys.has(item.stableKey)}
                    onToggleShotlist={() => handleToggleShotlist(item.stableKey)}
                    onToggleCaptured={() => handleToggleCaptured(item.stableKey)}
                    selectionMode={isBatchTagMode}
                    isSelected={batchSelectedKeys.has(item.key)}
                    onToggleSelect={() => handleToggleBatchSelect(item.key)}
                  />
                ))}
              </div>
            ) : isCategoryDetailOpen ? (
              <div className="space-y-3">
                <div className="text-center py-14 px-4 bg-white dark:bg-zinc-900 rounded-3xl border border-zinc-200 dark:border-zinc-800 space-y-2">
                  {galleryFilter !== "all" || selectedTags.length > 0 ? (
                    <>
                      <ImageIcon className="w-8 h-8 text-zinc-400 mx-auto" />
                      <h3 className="text-sm font-bold text-zinc-800 dark:text-zinc-200">
                        Không có ảnh nào trong bộ lọc này
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          setGalleryFilter("all");
                          setSelectedTags([]);
                        }}
                        className="mt-2 text-xs font-bold text-amber-600 dark:text-amber-400 underline"
                      >
                        Xem tất cả ảnh
                      </button>
                    </>
                  ) : (
                    <>
                      {currentCategoryMatchesSearch ? <ImageIcon className="w-8 h-8 text-zinc-400 mx-auto" /> : <Search className="w-8 h-8 text-zinc-400 mx-auto" />}
                      <h3 className="text-sm font-bold text-zinc-800 dark:text-zinc-200">
                        {currentCategoryMatchesSearch ? "Danh mục đang trống" : "Không tìm thấy ảnh phù hợp"}
                      </h3>
                      <p className="text-xs text-zinc-500 max-w-xs mx-auto">
                        {currentCategoryMatchesSearch ? "Hãy thêm ảnh để bắt đầu bộ sưu tập này." : "Hãy thử từ khóa khác hoặc chọn danh mục gợi ý phía trên."}
                      </p>
                      {currentCategoryMatchesSearch ? (
                        <button type="button" onClick={openCategoryGallery} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl bg-amber-500 px-4 text-xs font-bold text-zinc-950 hover:bg-amber-400"><Plus className="h-4 w-4" />Thêm ảnh vào danh mục</button>
                      ) : (
                        <button
                          onClick={() => {
                            setSearchQuery("");
                            setFilterStatus("all");
                          }}
                          className="mt-2 text-xs font-bold text-amber-600 dark:text-amber-400 underline"
                        >
                          Xóa bộ lọc tìm kiếm
                        </button>
                      )}
                    </>
                  )}
                </div>

              </div>
            ) : null}

          </div>
        )}
      </main>

      {showHomeScrollHint && currentSection === "home" && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: [0, -5, 0] }}
          transition={{ opacity: { duration: 0.25 }, y: { duration: 1.2, repeat: Infinity, ease: "easeInOut" } }}
          className="fixed bottom-16 left-1/2 z-20 -translate-x-1/2 pointer-events-none"
        >
          <div className="flex items-center gap-1.5 rounded-full border border-white/70 bg-zinc-900/80 px-3 py-1.5 text-[11px] font-bold text-white shadow-lg backdrop-blur-md dark:border-zinc-700/80">
            <span>Vuốt xuống để khám phá</span>
            <ChevronDown className="h-4 w-4 text-amber-300" />
          </div>
        </motion.div>
      )}

      {/* Floating Action Buttons (Scroll quick actions + AI Assistant) */}
      <div className="fixed right-3 bottom-5 z-30 flex flex-col items-center gap-2">
        {isCategoryDetailOpen &&
          showScrollQuickActions &&
          (currentSection === "kyyeu" || currentSection === "canhan") && (
            <>
              {galleryViewerItems.length > 0 && (
                <button
                  type="button"
                  onClick={openRandomGalleryImage}
                  aria-label="Quay dáng ngẫu nhiên"
                  title="Quay dáng ngẫu nhiên"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-300/60 bg-amber-500 text-zinc-950 shadow-lg active:scale-95 transition-all hover:bg-amber-400"
                >
                  <Dices className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
                aria-label="Lên đầu danh mục"
                title="Lên đầu danh mục"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200/80 bg-white/95 text-zinc-800 shadow-lg backdrop-blur-md active:scale-95 transition-all hover:border-amber-400 dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-100"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </>
          )}
        <button
          onClick={() => setActiveAdvisorModal({ pose: null, categoryName: "Tự do" })}
          title="AI Cố Vấn Dáng (Gemini 3.1 Pro)"
          className="w-12 h-12 rounded-2xl bg-violet-600 hover:bg-violet-700 text-white flex items-center justify-center shadow-lg shadow-violet-500/25 active:scale-95 transition-all"
        >
          <Sparkles className="w-5 h-5 animate-pulse" />
        </button>
      </div>

      {/* Batch Smart Tag fixed bottom panel (M3) */}
      {isCategoryDetailOpen &&
        isBatchTagMode &&
        (currentSection === "kyyeu" || currentSection === "canhan") && (
          <div className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-xl rounded-2xl border border-amber-400/60 bg-white/95 p-3 shadow-2xl backdrop-blur-xl dark:border-amber-600/60 dark:bg-zinc-900/95 space-y-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-zinc-900 dark:text-zinc-100">
                Đã chọn {batchSelectedKeys.size} ảnh
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (
                      galleryViewerItems.length > 0 &&
                      galleryViewerItems.every((item) => batchSelectedKeys.has(item.key))
                    ) {
                      setBatchSelectedKeys(new Set());
                    } else {
                      setBatchSelectedKeys(new Set(galleryViewerItems.map((item) => item.key)));
                    }
                    setBatchTagNotice(null);
                  }}
                  className="rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-bold text-zinc-700 hover:border-amber-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  {galleryViewerItems.length > 0 &&
                  galleryViewerItems.every((item) => batchSelectedKeys.has(item.key))
                    ? "Bỏ chọn"
                    : "Chọn hết"}
                </button>
                <button
                  type="button"
                  onClick={handleToggleBatchTagMode}
                  className="rounded-xl bg-zinc-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                >
                  Xong
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {ALL_POSE_TAGS.map((tag) => {
                const active = batchTagsToAdd.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setBatchTagsToAdd((prev) =>
                        prev.includes(tag.id)
                          ? prev.filter((id) => id !== tag.id)
                          : [...prev, tag.id],
                      );
                      setBatchTagNotice(null);
                    }}
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      active
                        ? "bg-amber-500 text-zinc-950 shadow-2xs"
                        : "border border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-amber-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    }`}
                  >
                    {tag.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2">
              {batchTagNotice ? (
                <span
                  className={`text-xs font-bold ${
                    batchTagNotice.isWarning
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-emerald-600 dark:text-emerald-400"
                  }`}
                >
                  {batchTagNotice.text}
                </span>
              ) : (
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Chọn ảnh và tag để gắn hàng loạt (giữ nguyên tag cũ)
                </span>
              )}
              <button
                type="button"
                disabled={
                  isApplyingBatchTags ||
                  batchSelectedKeys.size === 0 ||
                  batchTagsToAdd.length === 0
                }
                onClick={() => void handleApplyBatchTags()}
                className="shrink-0 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-zinc-950 shadow-sm transition hover:bg-amber-400 disabled:opacity-50"
              >
                {isApplyingBatchTags
                  ? "Đang gắn..."
                  : `Áp dụng cho ${batchSelectedKeys.size} ảnh`}
              </button>
            </div>
          </div>
        )}

      {/* Cover Toast (M4) */}
      {coverToast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-[90] rounded-full border px-4 py-2 text-xs font-bold text-white shadow-xl ${
            coverToast.isError
              ? "border-rose-300/80 bg-rose-600"
              : "border-emerald-300/80 bg-emerald-600"
          }`}
        >
          {coverToast.text}
        </div>
      )}

      {/* PWA Auto-Update Banner (M1) */}
      <PwaUpdateBanner />

      {/* Flat category gallery viewer (1-hand thumb zone, Pinch/Double-tap Zoom, Cue Card) */}
      {safeLightboxIndex !== null && galleryViewerItems[safeLightboxIndex] && (
        <GalleryLightbox
          items={galleryViewerItems}
          activeIndex={safeLightboxIndex}
          slideDirection={gallerySlideDirection}
          categoryLabel={currentCategory?.label}
          isAdminSessionVerified={isAdminSessionVerified}
          isCueCardOpen={isCueCardOpen}
          onSetCueCardOpen={setIsCueCardOpen}
          onMove={moveGallery}
          onRandom={moveGalleryRandom}
          onClose={() => {
            setIsCueCardOpen(false);
            setGalleryLightboxIndex(null);
          }}
          onDeleteCurrent={() => void deleteGalleryViewerItem()}
          shotlistKeys={shotlistKeys}
          capturedKeys={capturedKeys}
          onSetAsCover={currentCategory ? handleSetCurrentCategoryCover : undefined}
          onUpdateItemMetadata={handleUpdateGalleryItemMetadata}
        />
      )}
      {qrShareTarget && (
        <CategoryShareQrModal
          categoryLabel={qrShareTarget.label}
          shareUrl={qrShareTarget.shareUrl}
          onClose={() => setQrShareTarget(null)}
        />
      )}
      {shotlistQrModal && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
          role="presentation"
          onClick={() => setShotlistQrModal(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="shotlist-qr-title"
            className="relative w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl dark:bg-zinc-900"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Đóng mã QR Shotlist"
              onClick={() => setShotlistQrModal(null)}
              className="absolute right-3 top-3 rounded-full p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <X className="h-5 w-5" />
            </button>
            <h2 id="shotlist-qr-title" className="pr-7 text-lg font-black text-zinc-900 dark:text-white">
              QR Shotlist cho Khách / Mẫu
            </h2>
            <p className="mt-1 text-sm font-semibold text-zinc-600 dark:text-zinc-300">
              {shotlistQrModal.name}
              {shotlistQrModal.shootDate ? ` · ${shotlistQrModal.shootDate}` : ""} · {shotlistQrModal.photoCount} dáng
            </p>
            <div className="mx-auto mt-4 inline-flex rounded-2xl bg-white p-3 shadow-inner ring-1 ring-zinc-200">
              <QRCodeSVG
                value={shotlistQrModal.shareUrl}
                size={220}
                level="M"
                includeMargin
                title={`Mã QR Shotlist ${shotlistQrModal.name}`}
              />
            </div>
            <p className="mt-3 break-all rounded-xl bg-zinc-100 p-2.5 text-left text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {shotlistQrModal.shareUrl}
            </p>
            <p className="mt-2 text-xs text-zinc-500">
              Khách/mẫu quét QR hoặc mở link để xem trước các dáng & câu hướng dẫn, không cần đăng nhập.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(shotlistQrModal.shareUrl);
                    window.alert("Đã sao chép link Shotlist.");
                  } catch {
                    window.alert("Không thể sao chép tự động, vui lòng copy link phía trên.");
                  }
                }}
                className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-amber-500 px-4 text-sm font-bold text-zinc-950 hover:bg-amber-400"
              >
                Sao chép link
              </button>
              <button
                type="button"
                onClick={() => setShotlistQrModal(null)}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-200 px-4 text-sm font-bold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Đóng
              </button>
            </div>
          </section>
        </div>
      )}
      {recompressReport && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-3 sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRecompressReport(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="recompress-report-title" className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-zinc-900">
            <header className="flex items-start justify-between gap-4 border-b border-zinc-200 p-4 dark:border-zinc-700 sm:p-5">
              <div>
                <h2 id="recompress-report-title" className="text-lg font-black text-zinc-900 dark:text-white">{recompressReport.dryRun ? "Báo cáo chạy thử nén ảnh" : "Kết quả nén ảnh cũ"}</h2>
                <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">Đã quét {recompressReport.scanned} ảnh · {recompressReport.recompressed} ảnh {recompressReport.dryRun ? "đủ điều kiện" : "đã nén"} · bỏ qua {recompressReport.skipped} · lỗi {recompressReport.failed} · giảm {(recompressReport.savedBytes / 1024 / 1024).toFixed(2)} MB</p>
              </div>
              <button type="button" aria-label="Đóng báo cáo" onClick={() => setRecompressReport(null)} className="rounded-full p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"><X className="h-5 w-5" /></button>
            </header>
            <div className="overflow-auto">
              <table className="w-full min-w-[680px] border-collapse text-left text-xs sm:text-sm">
                <thead className="sticky top-0 bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"><tr><th className="p-2.5 sm:p-3">ID ảnh</th><th className="p-2.5 sm:p-3">MIME / dataUrl</th><th className="p-2.5 sm:p-3">Trước → sau</th><th className="p-2.5 sm:p-3">Trạng thái</th></tr></thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">{recompressReport.items.map((item) => (
                  <tr key={item.id} className="align-top text-zinc-700 dark:text-zinc-300">
                    <td className="max-w-[220px] break-all p-2.5 font-mono text-[11px] sm:p-3">{item.id}</td>
                    <td className="p-2.5 sm:p-3"><div>{item.mime || "không rõ MIME"}{item.width && item.height ? ` · ${item.width}×${item.height}` : ""}</div><div className="mt-1 text-[11px] text-zinc-500">{item.dataUrlLength?.toLocaleString() ?? 0} ký tự{item.hadWhitespace ? " · có khoảng trắng/xuống dòng" : " · không có khoảng trắng"}</div></td>
                    <td className="whitespace-nowrap p-2.5 sm:p-3">{(item.originalBytes / 1024).toFixed(1)} → {(item.compressedBytes / 1024).toFixed(1)} KB</td>
                    <td className="max-w-[220px] break-words p-2.5 sm:p-3">{recompressStatusLabel(item.status)}</td>
                  </tr>
                ))}</tbody>
              </table>
              {recompressReport.items.length === 0 && <p className="p-8 text-center text-sm text-zinc-500">Không có ảnh nào được trả về trong báo cáo.</p>}
            </div>
            <footer className="flex justify-end border-t border-zinc-200 p-3 dark:border-zinc-700"><button type="button" onClick={() => setRecompressReport(null)} className="rounded-xl bg-zinc-900 px-4 py-2 text-sm font-bold text-white dark:bg-white dark:text-zinc-900">Đóng</button></footer>
          </section>
        </div>
      )}
      {activePoseModal && (
        <PoseModal
          pose={activePoseModal.pose}
          categoryName={activePoseModal.categoryName}
          isCategoryGallery={activePoseModal.poseKey.startsWith("category-gallery:v3:")}
          isAdminVerified={isAdminSessionVerified}
          reservedImageCount={activePoseModal.poseKey.startsWith("category-gallery:v3:") ? (currentCategory?.images?.filter((image) => !image.photoId).length || 0) : 0}
          poseKey={activePoseModal.poseKey}
          onClose={() => setActivePoseModal(null)}
          onOpenAdvisor={(pose, cat, initialPhoto) =>
            setActiveAdvisorModal({
              pose,
              categoryName: cat,
              poseKey: activePoseModal.poseKey,
              initialPhotoUrl: initialPhoto,
            })
          }
          onPhotosUpdated={refreshCategoryGalleryPhotos}
          onSetAsCover={(photoUrl) => {
            void handleSetCurrentCategoryCover(photoUrl);
          }}
        />
      )}

      {/* MODAL 2: EDIT COVER MODAL (With Pencil Icon branding) */}
      {activeEditCover && (
        <EditCoverModal
          isOpen={Boolean(activeEditCover)}
          title={activeEditCover.title}
          subtitle={activeEditCover.subtitle}
          currentImage={activeEditCover.currentImage}
          poseKey={activeEditCover.poseKey}
          onSave={handleSaveCoverImage}
          onClose={() => setActiveEditCover(null)}
        />
      )}

      {/* MODAL 3: AI POSE ADVISOR (Gemini 3.1 Pro) */}
      {activeAdvisorModal && (
        <AIPoseAdvisorModal
          pose={activeAdvisorModal.pose}
          categoryName={activeAdvisorModal.categoryName}
          poseKey={activeAdvisorModal.poseKey}
          initialPhotoUrl={activeAdvisorModal.initialPhotoUrl}
          onClose={() => setActiveAdvisorModal(null)}
          onPhotoSavedToPose={refreshPhotoCounts}
        />
      )}

      {/* MODAL 5: BACKUP & OFFLINE EXPORT */}
      {showBackupModal && (
        <BackupModal
          kyyeuData={kyyeuData}
          canhanData={canhanData}
          onDataRestored={handleDataRestored}
          onResetSession={handleResetSession}
          onClose={() => setShowBackupModal(false)}
        />
      )}

      {/* MODAL 6: ADD CATEGORY */}
      {customModalConfig.isOpen && (
        <AddCustomPoseModal
          currentSection={currentSection}
          onAddCategory={handleAddCategory}
          onClose={() => setCustomModalConfig({ isOpen: false })}
        />
      )}

      {/* MODAL 7: ANDROID INSTALL & OFFLINE GUIDE */}
      {showInstallModal && (
        <InstallGuideModal
          isOpen={showInstallModal}
          onClose={() => setShowInstallModal(false)}
          canInstallPwa={canInstallPwa}
          onInstallPwa={handleInstallPwa}
          onDownloadHtmlOffline={() => {
            exportSingleFileHtml(kyyeuData, canhanData);
          }}
        />
      )}

      {/* MODAL 8: CÁ NHÂN & CÀI ĐẶT */}
      {(showPersonalModal || showSettingsModal) && <PersonalModal
        isOpen={showPersonalModal || showSettingsModal}
        initialTab={personalModalTab}
        onClose={() => {
          setShowPersonalModal(false);
          setShowSettingsModal(false);
        }}
        darkMode={darkMode}
        onToggleDarkMode={handleToggleDarkMode}
        totalPoses={stats.totalPoses}
        doneCount={stats.totalCompleted}
        totalPhotos={stats.totalPhotos}
        onResetSession={handleResetSession}
        onRestoreDefaultData={handleRestoreDefaultData}
        onOpenBackup={() => setShowBackupModal(true)}
        onOpenInstallGuide={() => setShowInstallModal(true)}
        onDownloadHtmlOffline={() => exportSingleFileHtml(kyyeuData, canhanData)}
        onSyncComplete={refreshPhotoCounts}
      />}
      {categoryDeleteCandidate && (
        <CategoryDeleteConfirmModal
          categoryName={categoryDeleteCandidate.category.label}
          preview={categoryDeleteCandidate.preview}
          localPhotoCount={categoryDeleteCandidate.localPhotoCount}
          isDeleting={isDeletingCategory}
          error={categoryDeleteError}
          onConfirm={() => void confirmCategoryDeletion()}
          onClose={() => { if (!isDeletingCategory) setCategoryDeleteCandidate(null); }}
        />
      )}
    </div>
    </Suspense>
  );
}
