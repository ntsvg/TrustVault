import { Navigate, Outlet, useLocation } from "react-router-dom";
import { Spinner } from "../components/ui";
import { useAuth } from "./AuthContext";

// A convenience for the user: signed-out visitors are sent to the sign-in page instead of seeing
// a screen full of errors. It protects NOTHING by itself; every API call is authorized by the server.
export function ProtectedRoute() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <Spinner label="Checking your session" />;
  if (status === "anonymous") return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}
