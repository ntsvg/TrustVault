import { Link } from "react-router-dom";
import { EmptyState, buttonClass } from "../components/ui";

export function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 pb-16 pt-36">
      <EmptyState title="Page not found" action={<Link to="/" className={buttonClass("primary")}>Go to the home page</Link>}>
        The page you asked for does not exist.
      </EmptyState>
    </div>
  );
}
