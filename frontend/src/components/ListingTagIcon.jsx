import { Award, Crown, Flame, Gem, Sparkles, Sprout, Star, TrendingUp } from "lucide-react";

const TAG_MARKS = {
  "Hot Selling": {
    Icon: Flame,
    motion: "listing-tag-icon--flame",
    shell: "bg-rose-50 text-rose-600 ring-rose-200"
  },
  Trending: {
    Icon: TrendingUp,
    motion: "listing-tag-icon--trend",
    shell: "bg-indigo-50 text-indigo-600 ring-indigo-200"
  },
  "One of a Kind": {
    Icon: Gem,
    motion: "listing-tag-icon--gem",
    shell: "bg-amber-50 text-amber-600 ring-amber-200"
  },
  "Recently Added": {
    Icon: Sparkles,
    motion: "listing-tag-icon--spark",
    shell: "bg-emerald-50 text-emerald-600 ring-emerald-200"
  },
  Popular: {
    Icon: Star,
    motion: "listing-tag-icon--star",
    shell: "bg-fuchsia-50 text-fuchsia-600 ring-fuchsia-200"
  },
  Rising: {
    Icon: Sprout,
    motion: "listing-tag-icon--rise",
    shell: "bg-emerald-50 text-emerald-700 ring-emerald-200"
  },
  "Top Creator": {
    Icon: Crown,
    motion: "listing-tag-icon--crown",
    shell: "bg-brand-50 text-brand-700 ring-brand-200"
  }
};

const FALLBACK_MARK = {
  Icon: Award,
  motion: "listing-tag-icon--spark",
  shell: "bg-slate-50 text-slate-600 ring-slate-200"
};

export default function ListingTagIcon({ tag, compact = false }) {
  const mark = TAG_MARKS[tag] || FALLBACK_MARK;
  const Icon = mark.Icon;

  return (
    <span
      className={`listing-tag-icon inline-flex items-center justify-center ring-1 shadow-sm ${mark.shell} ${
        compact ? "h-8 w-8 rounded-xl" : "h-10 w-10 rounded-2xl"
      }`}
      role="img"
      aria-label={tag}
      title={tag}
    >
      <Icon
        className={`listing-tag-icon__glyph ${mark.motion} ${compact ? "h-4 w-4" : "h-[18px] w-[18px]"}`}
        strokeWidth={2.25}
        aria-hidden
      />
    </span>
  );
}

export function LandingTagList({
  tags,
  classFor,
  mobileAside = null,
  mobileClassName = "flex flex-wrap items-center gap-2 lg:hidden",
  desktopClassName = "hidden flex-wrap items-center gap-1.5 lg:flex",
  iconCompact = false
}) {
  const list = Array.isArray(tags) ? tags : [];
  const hasTags = list.length > 0;
  if (!hasTags && !mobileAside) {
    return null;
  }

  return (
    <>
      <div className={mobileClassName}>
        {hasTags
          ? list.map((tag) => <ListingTagIcon key={tag} tag={tag} compact={iconCompact} />)
          : null}
        {mobileAside}
      </div>
      {hasTags ? (
        <div className={desktopClassName}>
          {list.map((tag) => (
            <span key={tag} className={classFor(tag)}>
              {tag}
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
}
