export interface PoseTagDefinition {
  id: string;
  label: string;
}

export interface PoseTagGroup {
  id: string;
  label: string;
  tags: PoseTagDefinition[];
}

export const POSE_TAG_GROUPS: PoseTagGroup[] = [
  {
    id: "tu-the",
    label: "Tư thế",
    tags: [
      { id: "dung", label: "Đứng" },
      { id: "ngoi", label: "Ngồi" },
      { id: "nam", label: "Nằm" },
      { id: "buoc-di", label: "Bước đi" },
    ],
  },
  {
    id: "khung-hinh",
    label: "Khung hình",
    tags: [
      { id: "toan-than", label: "Toàn thân" },
      { id: "ban-than", label: "Bán thân" },
      { id: "can-mat", label: "Cận mặt" },
    ],
  },
  {
    id: "so-nguoi",
    label: "Số người",
    tags: [
      { id: "1-nguoi", label: "1 người" },
      { id: "cap-doi", label: "Cặp đôi" },
      { id: "nhom", label: "Nhóm" },
    ],
  },
  {
    id: "boi-canh",
    label: "Bối cảnh",
    tags: [
      { id: "ngoai-troi", label: "Ngoài trời" },
      { id: "trong-nha", label: "Trong nhà" },
      { id: "nguoc-sang", label: "Ngược sáng" },
    ],
  },
];

export const ALL_POSE_TAGS: Array<PoseTagDefinition & { groupId: string; groupLabel: string }> =
  POSE_TAG_GROUPS.flatMap((group) =>
    group.tags.map((tag) => ({
      ...tag,
      groupId: group.id,
      groupLabel: group.label,
    })),
  );

const POSE_TAG_LABEL_MAP = new Map<string, string>(
  ALL_POSE_TAGS.map((tag) => [tag.id, tag.label]),
);

export const MAX_CUE_PROMPT_LENGTH = 140;
export const MAX_AUTO_TAGS_PER_PHOTO = 6;
export const VALID_AUTO_TAG_IDS: readonly string[] = ALL_POSE_TAGS.map((tag) => tag.id);
const VALID_AUTO_TAG_SET = new Set<string>(VALID_AUTO_TAG_IDS);

export function sanitizeAutoTagResult(input: unknown): { tags: string[]; cuePrompt: string } {
  const obj = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const tags = normalizePoseTags(obj.tags)
    .filter((id) => VALID_AUTO_TAG_SET.has(id))
    .slice(0, MAX_AUTO_TAGS_PER_PHOTO);
  const cuePrompt = normalizeCuePrompt(obj.cuePrompt);
  return { tags, cuePrompt };
}

export function parseAutoTagJsonText(rawText: string): { tags: string[]; cuePrompt: string } {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return { tags: [], cuePrompt: "" };
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return sanitizeAutoTagResult(JSON.parse(withoutFences));
  } catch {
    const jsonMatch = withoutFences.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { tags: [], cuePrompt: "" };
    try {
      return sanitizeAutoTagResult(JSON.parse(jsonMatch[0]));
    } catch {
      return { tags: [], cuePrompt: "" };
    }
  }
}

export function normalizePoseTags(tags?: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== "string") continue;
    const cleaned = raw.trim().toLowerCase();
    if (!cleaned || cleaned.length > 40 || seen.has(cleaned)) continue;
    seen.add(cleaned);
    normalized.push(cleaned);
    if (normalized.length >= 20) break;
  }
  return normalized;
}

export function normalizeCuePrompt(cuePrompt?: unknown): string {
  if (typeof cuePrompt !== "string") return "";
  return cuePrompt.replace(/\s+/g, " ").trim().slice(0, MAX_CUE_PROMPT_LENGTH);
}

export function getPoseTagLabel(tagId: string): string {
  return POSE_TAG_LABEL_MAP.get(tagId) || tagId;
}

export function matchesSelectedTags(
  itemTags: string[] | undefined,
  selectedTags: string[],
): boolean {
  const normalizedSelected = normalizePoseTags(selectedTags);
  if (normalizedSelected.length === 0) return true;
  if (!itemTags || itemTags.length === 0) return false;
  const itemSet = new Set(normalizePoseTags(itemTags));
  return normalizedSelected.every((tag) => itemSet.has(tag));
}
