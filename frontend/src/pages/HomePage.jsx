import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import EventCard from "../components/EventCard";
import InfluencerCard from "../components/InfluencerCard";
import {
  normalizeFacebookPageUrl,
  normalizeInstagramProfileUrl,
  normalizeYoutubeUrl,
  parseInfluencerSocialLinks
} from "../utils/influencerSocial";
import DealCard from "../components/DealCard";
import DiscoverySectionCarousel from "../components/DiscoverySectionCarousel";
import ListingEmptyState from "../components/ListingEmptyState";
import LandingCarouselSlot from "../components/LandingCarouselSlot";
import HeroSlideshow from "../components/HeroSlideshow";
import HeroEventBadge, { HeroEventMark } from "../components/HeroEventBadge";
import LazyMount from "../components/LazyMount";
import { useHomeEntry } from "../context/HomeEntryContext";
import { fetchFeaturedEvents } from "../services/eventService";
import { fetchDeals, fetchInfluencers, trackInfluencerClick } from "../services/listingService";
import useFavorites from "../hooks/useFavorites";
import useCityFilter from "../hooks/useCityFilter";
import { formatDateUS } from "../utils/format";
import { getEventSortDate } from "../utils/eventSchedule";
import { trackEventClick } from "../services/eventService";
import { toDealCardItem } from "../utils/dealCardItem";
import { pickHomeCarouselSix, pickLandingSectionCards } from "../utils/homeCarouselCuration";
import {
  enrichEventWithCountdown,
  isUpcomingEvent,
  sortEventsByDate
} from "../utils/eventPopularity";
import { pickSpotlightThenFill, sortEventsWithHomeFeaturedFirst, isHomeFeaturedEvent } from "../utils/eventHomeFeatured";
import { DEFAULT_HERO_NARRATIVE } from "../utils/heroSlideCopy";
import { useRouteContentReady } from "../context/RouteContentReadyContext";

function HomePage() {
  const navigate = useNavigate();
  const {
    landingRevealed,
    setHomeChunkReady,
    setHomeDataBusy
  } = useHomeEntry();
  const { selectedCity, selectedCityLabel, setSelectedCity } = useCityFilter();
  const [trendingEvents, setTrendingEvents] = useState([]);
  const [landingEvents, setLandingEvents] = useState([]);
  const [liveInfluencers, setLiveInfluencers] = useState([]);
  const [liveDeals, setLiveDeals] = useState([]);
  const [landingDeals, setLandingDeals] = useState([]);
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [loadingInfluencers, setLoadingInfluencers] = useState(true);
  const [loadingDeals, setLoadingDeals] = useState(true);
  const { isFavorite, toggleFavorite } = useFavorites();
  const [heroNarrative, setHeroNarrative] = useState(DEFAULT_HERO_NARRATIVE);
  const [heroCopyStaggerDone, setHeroCopyStaggerDone] = useState(false);
  const onHeroNarrativeChange = useCallback((next) => {
    setHeroNarrative(next);
  }, []);
  const dataLoading = loadingEvents || loadingDeals || loadingInfluencers;
  useRouteContentReady(dataLoading);

  useEffect(() => {
    setHomeChunkReady(true);
  }, [setHomeChunkReady]);

  useEffect(() => {
    setHomeDataBusy(loadingEvents);
  }, [loadingEvents, setHomeDataBusy]);

  useEffect(() => {
    let active = true;

    async function loadTrendingEvents() {
      try {
        setLoadingEvents(true);
        // Request a high ceiling so the home grid can show every available upcoming event.
        const homeEventsLimit = 200;
        let response = await fetchFeaturedEvents({
          city: selectedCity || undefined,
          limit: homeEventsLimit
        });
        const initialRows = response?.data || [];
        if (selectedCity && initialRows.length === 0) {
          response = await fetchFeaturedEvents({ limit: homeEventsLimit });
          if (active) {
            setSelectedCity("");
          }
        }
        if (active) {
          const rawRows = response?.data || [];

          const enriched = sortEventsWithHomeFeaturedFirst(
            sortEventsByDate(
              rawRows
                .filter((event) => isHomeFeaturedEvent(event) || isUpcomingEvent(event))
                .map(enrichEventWithCountdown)
            )
          );

          // Hero slideshow stays a short curated set; the Trending grid shows all available.
          setTrendingEvents(pickSpotlightThenFill(enriched, 6));
          setLandingEvents(enriched);
        }
      } catch (_err) {
        if (active) {
          setTrendingEvents([]);
          setLandingEvents([]);
        }
      } finally {
        if (active) {
          setLoadingEvents(false);
        }
      }
    }

    loadTrendingEvents();
    return () => {
      active = false;
    };
  }, [selectedCity]);

  const citySuffix = selectedCity ? `in ${selectedCityLabel}` : "Near You";

  useEffect(() => {
    let active = true;
    async function loadInfluencersAndDeals() {
      try {
        setLoadingInfluencers(true);
        setLoadingDeals(true);
        let [influencerResponse, dealsResponse] = await Promise.all([
          fetchInfluencers({
            city: selectedCity || undefined,
            sort: "popularity"
          }),
          fetchDeals({
            city: selectedCity || undefined,
            sort: "popularity",
            only_active: "true"
          })
        ]);
        // Deals are sparse by city — if the selected city has none, still show
        // active deals from other cities so the home section is not empty.
        let dealRows = Array.isArray(dealsResponse?.data) ? dealsResponse.data : [];
        if (selectedCity && dealRows.length === 0) {
          dealsResponse = await fetchDeals({ sort: "popularity", only_active: "true" });
          dealRows = Array.isArray(dealsResponse?.data) ? dealsResponse.data : [];
        }
        if (selectedCity) {
          const inflRows = influencerResponse?.data || [];
          if (inflRows.length === 0 && dealRows.length === 0) {
            [influencerResponse, dealsResponse] = await Promise.all([
              fetchInfluencers({ sort: "popularity" }),
              fetchDeals({ sort: "popularity", only_active: "true" })
            ]);
            dealRows = Array.isArray(dealsResponse?.data) ? dealsResponse.data : [];
            if (active) {
              setSelectedCity("");
            }
          }
        }
        if (!active) {
          return;
        }
        const influencerRows = influencerResponse?.data || [];
        setLiveInfluencers(influencerRows.slice(0, 12));

        try {
          const dealPool = dealRows.slice(0, 120);
          setLiveDeals(pickHomeCarouselSix(dealPool));
          setLandingDeals(pickLandingSectionCards(dealPool, { limit: 6 }));
        } catch (_dealErr) {
          if (active) {
            setLiveDeals([]);
            setLandingDeals([]);
          }
        }
      } catch (_err) {
        if (active) {
          setLiveInfluencers([]);
          setLiveDeals([]);
          setLandingDeals([]);
        }
      } finally {
        if (active) {
          setLoadingInfluencers(false);
          setLoadingDeals(false);
        }
      }
    }
    loadInfluencersAndDeals();
    return () => {
      active = false;
    };
  }, [selectedCity]);

  const sleek = [0.25, 0.46, 0.45, 0.94];
  const landingHandoffEase = [0.19, 1, 0.22, 1];

  const heroActionPill =
    "inline-flex h-11 w-full shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3.5 text-sm font-semibold leading-none transition focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 sm:px-4 lg:h-9 lg:w-auto lg:px-3.5 lg:text-xs";
  const heroActionGhost = `${heroActionPill} border border-white/30 bg-white/10 text-white backdrop-blur hover:bg-white/20`;
  const heroActionPrimary = `${heroActionPill} border border-white/20 bg-brand-600 text-white shadow-sm hover:bg-brand-700 lg:bg-gradient-to-r lg:from-rose-500 lg:via-fuchsia-500 lg:to-indigo-500 lg:shadow-[0_12px_28px_rgba(244,63,94,0.18)] lg:ring-1 lg:ring-white/15 lg:hover:-translate-y-0.5`;

  return (
    <>
      <motion.div
        className="space-y-5 pb-8 lg:space-y-10"
        initial={false}
        animate={landingRevealed ? { opacity: 1, y: 0 } : { opacity: 0, y: 10 }}
        transition={{
          opacity: { duration: 0.78, ease: landingHandoffEase },
          y: { duration: 0.78, ease: landingHandoffEase }
        }}
        aria-hidden={!landingRevealed}
        style={{ pointerEvents: landingRevealed ? "auto" : "none" }}
      >
      <section className="overflow-hidden rounded-[1.35rem] border border-slate-200 bg-gradient-to-br from-slate-900 to-slate-700 px-3.5 py-3.5 text-white max-lg:-mx-3 sm:rounded-3xl sm:px-8 sm:py-7 lg:mx-0 lg:rounded-3xl lg:px-10 lg:py-7">
        <div className="grid grid-cols-1 items-center gap-3.5 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-stretch lg:gap-8">
          <div className="order-2 flex min-h-0 flex-col lg:order-1 lg:h-full lg:pr-2">
            <div className="shrink-0 overflow-hidden">
              <AnimatePresence mode="wait">
                <motion.h1
                  key={heroNarrative.headline}
                  initial={{ opacity: 0, y: 16 }}
                  animate={
                    landingRevealed ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }
                  }
                  exit={{ opacity: 0, y: -8 }}
                  transition={{
                    delay: landingRevealed && !heroCopyStaggerDone ? 0.22 : 0,
                    duration: heroCopyStaggerDone ? 0.38 : 0.68,
                    ease: sleek
                  }}
                  style={{ willChange: "transform, opacity" }}
                  onAnimationComplete={() => {
                    if (landingRevealed) {
                      setHeroCopyStaggerDone(true);
                    }
                  }}
                  className="max-w-2xl text-xl font-bold leading-snug text-white sm:text-3xl lg:bg-gradient-to-br lg:from-white lg:via-white lg:to-slate-200/90 lg:bg-clip-text lg:text-4xl lg:text-transparent"
                >
                  {heroNarrative.headline}
                </motion.h1>
              </AnimatePresence>
              {landingRevealed && !heroCopyStaggerDone ? (
                <motion.div
                  aria-hidden
                  className="mt-2 h-0.5 max-w-[4.5rem] rounded-full bg-gradient-to-r from-rose-400/0 via-white/70 to-fuchsia-400/0"
                  initial={{ scaleX: 0, opacity: 0 }}
                  animate={{ scaleX: 1, opacity: 1 }}
                  transition={{ delay: 0.42, duration: 0.55, ease: sleek }}
                  style={{ transformOrigin: "left center" }}
                />
              ) : null}
            </div>

            <div className="mt-3 flex min-h-0 flex-col gap-3 sm:mt-4 lg:mt-4 lg:flex-1">
              <div className="relative min-h-0 lg:flex-1 lg:overflow-hidden lg:overscroll-none">
                <AnimatePresence mode="wait">
                  <motion.p
                    key={heroNarrative.subline}
                    initial={
                      heroCopyStaggerDone ? { opacity: 0 } : { opacity: 0, y: 12 }
                    }
                    animate={
                      landingRevealed
                        ? heroCopyStaggerDone
                          ? { opacity: 1 }
                          : { opacity: 1, y: 0 }
                        : heroCopyStaggerDone
                          ? { opacity: 0 }
                          : { opacity: 0, y: 12 }
                    }
                    exit={heroCopyStaggerDone ? { opacity: 0 } : { opacity: 0, y: -6 }}
                    transition={{
                      delay:
                        landingRevealed && !heroCopyStaggerDone ? 0.4 : heroCopyStaggerDone ? 0.04 : 0,
                      duration: heroCopyStaggerDone ? 0.34 : 0.62,
                      ease: sleek
                    }}
                    style={{ willChange: "opacity" }}
                    className="line-clamp-3 max-w-xl text-sm leading-relaxed text-slate-200/95 lg:line-clamp-4 lg:text-[14px] lg:leading-[1.65]"
                  >
                    {heroNarrative.subline}
                  </motion.p>
                </AnimatePresence>
              </div>
            </div>

            <motion.div
              initial={false}
              animate={
                landingRevealed ? { opacity: 1, y: 0 } : { opacity: 0, y: 12 }
              }
              transition={{ duration: 0.65, delay: landingRevealed ? 0.48 : 0, ease: sleek }}
              className="mt-4 hidden w-full grid-cols-2 items-center gap-2 sm:mt-8 md:grid lg:mt-4 lg:flex lg:w-auto lg:flex-nowrap lg:gap-2"
            >
              {heroNarrative.detailPath && heroNarrative.variant ? (
                <div className="hidden lg:contents">
                  <HeroEventBadge variant={heroNarrative.variant} alignActions />
                </div>
              ) : null}
              {heroNarrative.detailPath ? (
                <button
                  type="button"
                  onClick={() => {
                    trackEventClick(heroNarrative.detailPath.replace(/^\/events\//, "")).catch(() => {});
                    navigate(heroNarrative.detailPath);
                  }}
                  className={`order-3 lg:order-none ${heroActionGhost}`}
                >
                  View details
                </button>
              ) : null}
              <Link to="/events" className={`group relative order-2 col-span-2 overflow-hidden lg:order-none lg:col-auto ${heroActionPrimary}`}>
                <span className="pointer-events-none absolute inset-0 hidden opacity-0 transition duration-300 group-hover:opacity-100 lg:block">
                  <span className="absolute -left-1/4 top-0 h-full w-1/2 -skew-x-12 bg-white/20 blur-sm" />
                </span>
                <span className="relative">Explore Events</span>
              </Link>
              <Link
                to="/deals"
                className={`group relative overflow-hidden lg:order-none ${heroNarrative.detailPath ? "order-4" : "order-3 col-span-2 lg:col-auto"} ${heroActionGhost}`}
              >
                <span className="pointer-events-none absolute inset-0 hidden opacity-0 transition duration-300 group-hover:opacity-100 lg:block">
                  <span className="absolute inset-0 bg-gradient-to-r from-amber-400/20 via-rose-400/15 to-indigo-400/20" />
                </span>
                <span className="relative">Explore Deals</span>
              </Link>
            </motion.div>
          </div>
          <div className="relative order-1 lg:order-2">
            {heroNarrative.detailPath && heroNarrative.variant ? (
              <HeroEventMark
                variant={heroNarrative.variant}
                className="absolute left-3 top-3 z-20 lg:hidden"
              />
            ) : null}
            <HeroSlideshow
              featuredEvents={trendingEvents}
              onHeroNarrativeChange={onHeroNarrativeChange}
              gateReady={landingRevealed}
              narrativeHoldMs={900}
            />
          </div>
        </div>
      </section>

      <DiscoverySectionCarousel title={`Trending Events ${citySuffix}`} actionHref="/events" variant="landing-grid8">
        {loadingEvents
          ? Array.from({ length: 6 }).map((_, idx) => (
              <LandingCarouselSlot key={`event-skeleton-${idx}`} grid>
                <div className="min-h-[22rem] flex-1 animate-pulse rounded-3xl border border-slate-200 bg-white" />
              </LandingCarouselSlot>
            ))
          : landingEvents.length > 0
            ? landingEvents.map((item, idx) => {
                const card = (
                  <EventCard
                    variant="landing"
                    priority={idx === 0}
                    item={{
                      ...item,
                      id: item.id,
                      public_slug: item.public_slug,
                      title: item.title,
                      category: item.category_name || "General",
                      city: item.city_name || "City",
                      event_date: getEventSortDate(item) || item.event_date,
                      event_time: item.event_time,
                      date: formatDateUS(getEventSortDate(item) || item.event_date),
                      time: item.event_time ? String(item.event_time).slice(0, 5) : "",
                      price: item.price,
                      image: item.image_url,
                      galleryImages: item.gallery_image_urls
                    }}
                    isYayDealEvent={
                      item.is_yay_deal_event === 1 ||
                      item.is_yay_deal_event === true ||
                      String(item.is_yay_deal_event || "") === "1"
                    }
                    showPremiumBadge
                    isFavorite={isFavorite("event", item.id)}
                    tags={item.tags || []}
                    countdownLabel={item.countdownLabel}
                    onToggleFavorite={() =>
                      toggleFavorite({
                        listingType: "event",
                        listingId: item.id
                      })
                    }
                  />
                );
                return (
                  <LandingCarouselSlot key={item.id} grid>
                    {idx === 0 ? card : <LazyMount>{card}</LazyMount>}
                  </LandingCarouselSlot>
                );
              })
            : (
              <ListingEmptyState message="No events available right now." actionLabel="Browse events" href="/events" />
            )}
      </DiscoverySectionCarousel>

      <DiscoverySectionCarousel title={`Popular Influencers ${citySuffix}`} actionHref="/influencers" variant="landing-grid8">
        {loadingInfluencers
          ? Array.from({ length: 6 }).map((_, idx) => (
              <LandingCarouselSlot key={`influencer-skeleton-${idx}`} grid>
                <div className="min-h-[22rem] flex-1 animate-pulse rounded-3xl border border-slate-200 bg-white" />
              </LandingCarouselSlot>
            ))
          : liveInfluencers.length > 0
            ? liveInfluencers.slice(0, 6).map((item) => {
                const socialLinks = parseInfluencerSocialLinks(item.social_links);
                return (
                <LandingCarouselSlot key={item.id} grid>
                  <LazyMount>
                  <InfluencerCard
                    variant="landing"
                    item={{
                      id: item.id,
                      name: item.name,
                      category: item.category_name || "Lifestyle",
                      city: item.city_name || "City",
                      followers: item.followers_count || 0,
                      facebookFollowers: item.facebook_followers_count || 0,
                      youtubeSubscribers: item.youtube_subscribers_count || 0,
                      instagramUrl: normalizeInstagramProfileUrl(socialLinks.instagram),
                      facebookUrl: normalizeFacebookPageUrl(socialLinks.facebook),
                      youtubeUrl: normalizeYoutubeUrl(socialLinks.youtube),
                      tags: item.tags || [],
                      image: item.profile_image_url
                    }}
                    isFavorite={isFavorite("influencer", item.id)}
                    onViewDetails={(id) => trackInfluencerClick(id).catch(() => {})}
                    onToggleFavorite={() =>
                      toggleFavorite({
                        listingType: "influencer",
                        listingId: item.id
                      })
                    }
                  />
                  </LazyMount>
                </LandingCarouselSlot>
                );
              })
            : (
              <ListingEmptyState message="No influencers available right now." actionLabel="Browse influencers" href="/influencers" />
            )}
      </DiscoverySectionCarousel>

      <DiscoverySectionCarousel title={`Top Deals ${citySuffix}`} actionHref="/deals" variant="landing-grid8">
        {loadingDeals
          ? Array.from({ length: 6 }).map((_, idx) => (
              <LandingCarouselSlot key={`deal-skeleton-${idx}`} grid>
                <div className="min-h-[22rem] flex-1 animate-pulse rounded-3xl border border-slate-200 bg-white" />
              </LandingCarouselSlot>
            ))
          : landingDeals.length > 0
            ? landingDeals.map((item) => (
                <LandingCarouselSlot key={item.id} grid>
                  <LazyMount>
                  <DealCard
                    variant="landing"
                    item={toDealCardItem(item)}
                    tags={item.tags || []}
                    isPremium={item.is_premium === 1 || item.is_premium === true}
                    showPremiumBadge
                    isFavorite={isFavorite("deal", item.id)}
                    onToggleFavorite={() =>
                      toggleFavorite({
                        listingType: "deal",
                        listingId: item.id
                      })
                    }
                  />
                  </LazyMount>
                </LandingCarouselSlot>
              ))
            : (
              <ListingEmptyState message="No deals available right now." actionLabel="Browse deals" href="/deals" />
            )}
      </DiscoverySectionCarousel>

      </motion.div>
    </>
  );
}

export default HomePage;
