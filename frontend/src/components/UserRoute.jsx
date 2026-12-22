import { Navigate, useLocation } from "react-router-dom";
import useAuth from "../hooks/useAuth";
import { safeReturnPath } from "../utils/postGoogleSignIn";

function UserRoute({ children }) {
  const { authReady, isAuthenticated, isUser, isOrganizer, isAdmin } = useAuth();
  const location = useLocation();

  if (!authReady) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <p className="text-sm text-slate-500">Loading your workspace…</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    const candidate = `${location.pathname}${location.search || ""}${location.hash || ""}`;
    const next = safeReturnPath(candidate);
    const params = new URLSearchParams();
    if (next && next !== "/login" && next !== "/admin") {
      params.set("next", next);
    }
    const emailHint = String(new URLSearchParams(location.search || "").get("email") || "")
      .trim()
      .toLowerCase();
    if (emailHint) {
      params.set("email", emailHint);
    }
    const qs = params.toString();
    return <Navigate to={qs ? `/login?${qs}` : "/login"} replace />;
  }
  if (isAdmin) {
    return <Navigate to="/dashboard/admin" replace />;
  }
  if (!isUser && !isOrganizer) {
    return <Navigate to="/" replace />;
  }
  return children;
}

export default UserRoute;
