import { Route, Routes } from "react-router-dom";
import { ProtectedRoute } from "./auth/ProtectedRoute";
import { AppLayout, PublicLayout } from "./components/Layout";
import { AdminAudit } from "./pages/AdminAudit";
import { Dashboard } from "./pages/Dashboard";
import { DocumentPage } from "./pages/DocumentPage";
import { Landing } from "./pages/Landing";
import { Login } from "./pages/Login";
import { NotFound } from "./pages/NotFound";
import { Profile } from "./pages/Profile";
import { Register } from "./pages/Register";
import { Upload } from "./pages/Upload";
import { Viewer } from "./pages/Viewer";

export function App() {
  return (
    <Routes>
      {/* Full-screen sign-in layouts. */}
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Landing />} />
        <Route path="*" element={<NotFound />} />
      </Route>
      {/* Signed-in area. The guard is a convenience; the server authorizes every request. */}
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/upload" element={<Upload />} />
          <Route path="/documents/:id" element={<DocumentPage />} />
          <Route path="/documents/:id/view" element={<Viewer />} />
          <Route path="/admin/audit" element={<AdminAudit />} />
          <Route path="/profile" element={<Profile />} />
        </Route>
      </Route>
    </Routes>
  );
}
