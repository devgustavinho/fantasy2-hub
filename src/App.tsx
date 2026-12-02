import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/contexts/AuthContext";
import { AdminOnlyRoute, ProtectedRoute, StaffRoute } from "@/components/ProtectedRoute";
import { TopBar, BottomDock } from "@/components/Navbar";
import { DesktopSidebar } from "@/components/DesktopSidebar";
import { OnboardingBanner } from "@/components/OnboardingBanner";
import { PortalWelcomeGate } from "@/components/PortalWelcomeGate";
import { VisitBeacon } from "@/components/VisitBeacon";
import { getHiddenSigninPath } from "@/lib/hiddenSignin";
import Login from "@/pages/Login";
import Discontinued from "@/pages/Discontinued";
import Home from "@/pages/Home";
import PortalWelcome from "@/pages/PortalWelcome";
import TopicsList from "@/pages/TopicsList";
import TopicsHistory from "@/pages/TopicsHistory";
import TopicDetail from "@/pages/TopicDetail";
import TopicShortLink from "@/pages/TopicShortLink";
import AdminPanel from "@/pages/AdminPanel";
import UserManagement from "@/pages/UserManagement";
import Profile from "@/pages/Profile";
import Services from "@/pages/Services";
import ServiceDetail from "@/pages/ServiceDetail";
import ServiceShortLink from "@/pages/ServiceShortLink";
import MyService from "@/pages/MyService";
import AuditLog from "@/pages/AuditLog";
import ServiceTagsAdmin from "@/pages/ServiceTagsAdmin";
import ApartmentMap from "@/pages/ApartmentMap";
import RecommendationsList from "@/pages/RecommendationsList";
import RecommendationDetail from "@/pages/RecommendationDetail";
import Faq from "@/pages/Faq";
import ClimateList from "@/pages/ClimateList";
import ClimateDetail from "@/pages/ClimateDetail";
import ImprovementsBoard from "@/pages/ImprovementsBoard";
import WelcomeAdmin from "@/pages/WelcomeAdmin";
import OnboardingPreview from "@/pages/OnboardingPreview";
import SystemSettings from "@/pages/SystemSettings";
import AskCondo from "@/pages/AskCondo";
import Horarios from "@/pages/Horarios";
import Documentos from "@/pages/Documentos";
import ContabilList from "@/pages/ContabilList";
import ContabilDetail from "@/pages/ContabilDetail";

const hiddenSigninPath = getHiddenSigninPath();

const queryClient = new QueryClient();

function RedirectServicoToNegocio() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/negocios/${id}`} replace />;
}

function RedirectRecomendacaoToContato() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/contatos-condominio/${id}`} replace />;
}

function AppLayout({
  children,
  bare = false,
}: {
  children: React.ReactNode;
  /** Wizard de boas-vindas: sem banner de dispositivo nem dock pesado. */
  bare?: boolean;
}) {
  // Shell de viewport: TopBar + main (scroll) + tab bar (mobile).
  // A tab bar fica FORA do main — não usa sticky/fixed e não some ao rolar.
  return (
    <div className="flex h-[100dvh] min-h-0 min-w-0 overflow-hidden bg-background">
      {!bare && <DesktopSidebar />}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {!bare && <TopBar />}
        {!bare && <OnboardingBanner />}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-y-contain md:px-2 lg:px-4">
          <PortalWelcomeGate>{children}</PortalWelcomeGate>
        </main>
        {!bare && <BottomDock />}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <VisitBeacon />
        <BrowserRouter>
          <Routes>
            {/* Login só na rota oculta (build env). Rotas públicas antigas → descontinuação. */}
            {hiddenSigninPath ? <Route path={hiddenSigninPath} element={<Login />} /> : null}
            <Route path="/login" element={<Discontinued />} />
            <Route path="/register" element={<Discontinued />} />
            <Route path="/esqueci-senha" element={<Discontinued />} />
            <Route path="/redefinir-senha" element={<Discontinued />} />
            <Route path="/boas-vindas" element={<Discontinued />} />

            <Route element={<ProtectedRoute />}>
              <Route
                path="/primeiros-passos"
                element={
                  <AppLayout bare>
                    <PortalWelcome />
                  </AppLayout>
                }
              />
              <Route
                path="/"
                element={
                  <AppLayout>
                    <Home />
                  </AppLayout>
                }
              />
              <Route
                path="/pautas"
                element={
                  <AppLayout>
                    <TopicsList />
                  </AppLayout>
                }
              />
              <Route
                path="/pautas/historico"
                element={
                  <AppLayout>
                    <TopicsHistory />
                  </AppLayout>
                }
              />
              <Route
                path="/topics/:id"
                element={
                  <AppLayout>
                    <TopicDetail />
                  </AppLayout>
                }
              />
              <Route
                path="/t/:code"
                element={
                  <AppLayout>
                    <TopicShortLink />
                  </AppLayout>
                }
              />
              <Route
                path="/perfil"
                element={
                  <AppLayout>
                    <Profile />
                  </AppLayout>
                }
              />
              <Route
                path="/negocios"
                element={
                  <AppLayout>
                    <Services />
                  </AppLayout>
                }
              />
              <Route
                path="/negocios/meu"
                element={
                  <AppLayout>
                    <MyService />
                  </AppLayout>
                }
              />
              <Route
                path="/negocios/:id"
                element={
                  <AppLayout>
                    <ServiceDetail />
                  </AppLayout>
                }
              />
              <Route
                path="/n/:slug"
                element={
                  <AppLayout>
                    <ServiceShortLink />
                  </AppLayout>
                }
              />
              <Route path="/servicos" element={<Navigate to="/negocios" replace />} />
              <Route path="/servicos/meu" element={<Navigate to="/negocios/meu" replace />} />
              <Route path="/servicos/:id" element={<RedirectServicoToNegocio />} />
              <Route
                path="/contatos-condominio"
                element={
                  <AppLayout>
                    <RecommendationsList />
                  </AppLayout>
                }
              />
              <Route
                path="/contatos-condominio/:id"
                element={
                  <AppLayout>
                    <RecommendationDetail />
                  </AppLayout>
                }
              />
              <Route path="/recomendacoes" element={<Navigate to="/contatos-condominio" replace />} />
              <Route path="/recomendacoes/:id" element={<RedirectRecomendacaoToContato />} />
              <Route
                path="/faq"
                element={
                  <AppLayout>
                    <Faq />
                  </AppLayout>
                }
              />
              <Route
                path="/horarios"
                element={
                  <AppLayout>
                    <Horarios />
                  </AppLayout>
                }
              />
              <Route
                path="/documentos"
                element={
                  <AppLayout>
                    <Documentos />
                  </AppLayout>
                }
              />
              <Route
                path="/perguntar"
                element={
                  <AppLayout>
                    <AskCondo />
                  </AppLayout>
                }
              />
              <Route
                path="/clima"
                element={
                  <AppLayout>
                    <ClimateList />
                  </AppLayout>
                }
              />
              <Route
                path="/clima/:id"
                element={
                  <AppLayout>
                    <ClimateDetail />
                  </AppLayout>
                }
              />
              <Route
                path="/melhorias"
                element={
                  <AppLayout>
                    <ImprovementsBoard />
                  </AppLayout>
                }
              />
              <Route
                path="/contabil"
                element={
                  <AppLayout>
                    <ContabilList />
                  </AppLayout>
                }
              />
              <Route
                path="/contabil/:id"
                element={
                  <AppLayout>
                    <ContabilDetail />
                  </AppLayout>
                }
              />
            </Route>

            <Route element={<StaffRoute />}>
              <Route
                path="/admin"
                element={
                  <AppLayout>
                    <AdminPanel />
                  </AppLayout>
                }
              />
              <Route
                path="/admin/configuracoes"
                element={
                  <AppLayout>
                    <SystemSettings />
                  </AppLayout>
                }
              />
              <Route
                path="/admin/usuarios"
                element={
                  <AppLayout>
                    <UserManagement />
                  </AppLayout>
                }
              />
            </Route>

            <Route element={<AdminOnlyRoute />}>
              <Route
                path="/admin/auditoria"
                element={
                  <AppLayout>
                    <AuditLog />
                  </AppLayout>
                }
              />
              <Route
                path="/admin/tags"
                element={
                  <AppLayout>
                    <ServiceTagsAdmin />
                  </AppLayout>
                }
              />
              <Route
                path="/admin/apartamentos"
                element={
                  <AppLayout>
                    <ApartmentMap />
                  </AppLayout>
                }
              />
              <Route
                path="/admin/boas-vindas"
                element={
                  <AppLayout>
                    <WelcomeAdmin />
                  </AppLayout>
                }
              />
              <Route
                path="/admin/preview-onboarding"
                element={
                  <AppLayout>
                    <OnboardingPreview />
                  </AppLayout>
                }
              />
            </Route>

            {/* Rotas desconhecidas (e PWA antiga) → página de descontinuação */}
            <Route path="*" element={<Discontinued />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
