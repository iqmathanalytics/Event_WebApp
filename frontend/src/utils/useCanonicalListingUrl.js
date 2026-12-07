import { useEffect } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";

/** Location state flag: URL was rewritten to the canonical public_slug only. */
export const CANONICAL_LISTING_REDIRECT_STATE = "canonicalListingRedirect";

/**
 * Replace legacy / title-drift URLs with the canonical public_slug path.
 * Uses replace + a state flag so detail pages can skip remount refetch and
 * NavigationProgress can skip a second full-page overlay.
 */
export function useCanonicalListingUrl(listing, buildPath) {
  const { slug } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!listing || !slug || !buildPath) {
      return;
    }
    const canonical = buildPath(listing);
    const current = window.location.pathname;
    if (!canonical || canonical === current) {
      return;
    }
    const prevState =
      location.state && typeof location.state === "object" && !Array.isArray(location.state)
        ? location.state
        : {};
    navigate(canonical, {
      replace: true,
      preventScrollReset: true,
      state: {
        ...prevState,
        [CANONICAL_LISTING_REDIRECT_STATE]: true
      }
    });
  }, [listing, slug, buildPath, navigate, location.state]);
}
