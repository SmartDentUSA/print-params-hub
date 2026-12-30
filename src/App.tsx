import { lazy, Suspense } from "react";
import { Routes, Route, useLocation, Navigate, useParams } from "react-router-dom";
import Index from "./pages/Index";
import { isInstitutionalHost } from './utils/institutionalHost';
import { beyondPagePublicSlug } from "@/lib/beyondPage";
import NotFound from "./pages/NotFound";
import { Footer } from "./components/Footer";
import { usePageTracking } from "./hooks/usePageTracking";
import { ChunkErrorBoundary } from "./components/ChunkErrorBoundary";
import { ReformatBatchWidget } from "./components/ReformatBatchWidget";
import { SessionPresence } from "@/hooks/useSessionPresence";
import { PushOptInGate } from "./components/PushOptInGate";

// Lazy: heavy / admin / non-landing routes
const AdminViewSecure = lazy(() => import("./pages/AdminViewSecure"));
const OAuthConsent = lazy(() => import("./pages/OAuthConsent"));
const SuporteTecnico = lazy(() => import("./pages/SuporteTecnico"));
const ClientLogin = lazy(() => import("./pages/ClientLogin"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const KnowledgeBase = lazy(() => import("./pages/KnowledgeBase"));
const ProductPage = lazy(() => import("./pages/ProductPage"));
const TestimonialPage = lazy(() => import("./pages/TestimonialPage"));
const CategoryPage = lazy(() => import("./pages/CategoryPage"));
const DocumentProxyRoute = lazy(() => import("./pages/DocumentProxyRoute"));
const About = lazy(() => import("./pages/About"));
const ParameterPageExample = lazy(() => import("./pages/ParameterPageExample"));
const ResinRedirect = lazy(() => import("./pages/ResinRedirect"));
const AgentEmbed = lazy(() => import("./pages/AgentEmbed"));
const AgendaPublica = lazy(() => import("./pages/AgendaPublica"));
const EventAgendaTV = lazy(() => import("./pages/EventAgendaTV"));
const EventSpeakerBooking = lazy(() => import("./pages/EventSpeakerBooking"));
const EventPublicAgenda = lazy(() => import("./pages/EventPublicAgenda"));
const BeyondDigital = lazy(() => import("./pages/BeyondDigital"));

const PublicFormPage = lazy(() => import("./pages/PublicFormPage"));
const PublicLandingPage = lazy(() => import("./pages/PublicLandingPage"));
const PublicBioPage = lazy(() => import("./pages/PublicBioPage"));
const PublicCourseEnrollment = lazy(() => import("./pages/PublicCourseEnrollment"));
const PublicNps = lazy(() => import("./pages/PublicNps"));
const PublicRaffle = lazy(() => import("./pages/PublicRaffle"));

const ProfessionalCoursePortal = lazy(() => import("./pages/ProfessionalCoursePortal"));
const KolTransparencyPortal = lazy(() => import("./pages/KolTransparencyPortal"));
const ROICalculatorPage = lazy(() => import("./pages/ROICalculatorPage"));
const PublicDistributorRegister = lazy(() => import("./pages/PublicDistributorRegister"));
const DistributorCountryPage = lazy(() => import("./pages/DistributorCountryPage"));
const DistributorDetailPage = lazy(() => import("./pages/DistributorDetailPage"));
const KnowledgeArticleRedirect = lazy(() => import("./pages/KnowledgeArticleRedirect"));
const SupportResources = lazy(() => import("./pages/SupportResources"));
const SmartOpsFormFlowStandalone = lazy(() => import("./pages/SmartOpsFormFlowStandalone"));
const WaFlowVisualizerPage = lazy(() => import("./pages/WaFlowVisualizerPage"));
const PainelComercial = lazy(() => import("./pages/PainelComercial"));
const CrmFunil = lazy(() => import("./pages/CrmFunil"));
const ProposalPublic = lazy(() => import("./pages/ProposalPublic"));
const TurmaWelcome = lazy(() => import("./pages/TurmaWelcome"));
const UsadosList = lazy(() => import("./pages/UsadosList"));
const UsadosDetail = lazy(() => import("./pages/UsadosDetail"));
const UsadosMeusAnuncios = lazy(() => import("./pages/UsadosMeusAnuncios"));
const DraLIA = lazy(() => import("./components/DraLIA"));

// Social Publisher (heavy admin sub-app)
const SocialLayout = lazy(() => import("./components/social/SocialLayout").then(m => ({ default: m.SocialLayout })));
const SocialDashboard = lazy(() => import("./components/social/SocialDashboard").then(m => ({ default: m.SocialDashboard })));
const SocialPostsBank = lazy(() => import("./components/social/SocialPostsBank").then(m => ({ default: m.SocialPostsBank })));
const SocialPostEditor = lazy(() => import("./components/social/editor/SocialPostEditor").then(m => ({ default: m.SocialPostEditor })));
const SocialCalendar = lazy(() => import("./components/social/calendar/SocialCalendar").then(m => ({ default: m.SocialCalendar })));
const SocialAnalytics = lazy(() => import("./components/social/SocialAnalytics").then(m => ({ default: m.SocialAnalytics })));
const SocialFlowsList = lazy(() => import("./components/social/flows/SocialFlowsList").then(m => ({ default: m.SocialFlowsList })));
const SocialFlowEditor = lazy(() => import("./components/social/flows/SocialFlowEditor").then(m => ({ default: m.SocialFlowEditor })));
const SocialFlowSessions = lazy(() => import("./components/social/flows/SocialFlowSessions").then(m => ({ default: m.SocialFlowSessions })));
const SocialBroadcasts = lazy(() => import("./components/social/broadcasts/SocialBroadcasts").then(m => ({ default: m.SocialBroadcasts })));
const SocialSequences = lazy(() => import("./components/social/broadcasts/SocialSequences").then(m => ({ default: m.SocialSequences })));
const SocialContacts = lazy(() => import("./components/social/broadcasts/SocialContacts").then(m => ({ default: m.SocialContacts })));
const SocialReviews = lazy(() => import("./components/social/reviews/SocialReviews").then(m => ({ default: m.SocialReviews })));
const SocialInbox = lazy(() => import("./components/social/inbox/SocialInbox").then(m => ({ default: m.SocialInbox })));
const SocialBulkScheduler = lazy(() => import("./components/social/bulk/SocialBulkScheduler").then(m => ({ default: m.SocialBulkScheduler })));
const PostGrupos = lazy(() => import("./components/social/PostGrupos").then(m => ({ default: m.PostGrupos })));

function PageTracker() {
  usePageTracking();
  return null;
}

// /turma157 → tela de boas-vindas; qualquer outro slug raiz continua no Index
function RootSlugGate() {
  const { brandSlug } = useParams();
  if (/^turma\d+$/i.test(String(brandSlug || ""))) return <TurmaWelcome />;
  return <Index />;
}

function LegacyProfessionalPageRedirect() {
  const { slug = "" } = useParams();
  const location = useLocation();
  return (
    <Navigate
      replace
      to={{ pathname: `/kol/${beyondPagePublicSlug(slug)}`, search: location.search, hash: location.hash }}
    />
  );
}

function CanonicalProfessionalPageRoute() {
  const { slug = "" } = useParams();
  const location = useLocation();
  const canonicalSlug = beyondPagePublicSlug(slug);
  if (slug.toLowerCase() !== canonicalSlug) {
    return <Navigate replace to={{ pathname: `/kol/${canonicalSlug}`, search: location.search, hash: location.hash }} />;
  }
  return <ProfessionalCoursePortal variant={new URLSearchParams(location.search).has("acesso") ? undefined : "beyond"} />;
}

function RouteFallback() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-surface">
      <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

const App = () => (
  <>
    <ChunkErrorBoundary>
    <SessionPresence />
    <PushOptInGate />
    <Suspense fallback={<RouteFallback />}>
    <Routes>
      <Route path="/" element={isInstitutionalHost(window.location.hostname)
        ? <KnowledgeBase lang="pt" forcedTab="institucional" />
        : <Navigate to="/base-conhecimento?tab=parametros" replace />} />
      <Route path="/:brandSlug" element={<RootSlugGate />} />
      <Route path="/:brandSlug/:modelSlug" element={<Index />} />
      <Route path="/:brandSlug/:modelSlug/:resinSlug" element={<Index />} />
      <Route path="/smartops" element={<AdminViewSecure />} />
      <Route path="/.lovable/oauth/consent" element={<OAuthConsent />} />
      <Route path="/admin" element={<Navigate to="/smartops" replace />} />
      <Route path="/entrar" element={<ClientLogin />} />
     <Route path="/entrar/:token" element={<ClientLogin />} />
     <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/painel-comercial" element={<PainelComercial />} />
      <Route path="/crm" element={<CrmFunil />} />
      <Route path="/proposta/:token" element={<ProposalPublic />} />
      <Route path="/suporte-tecnico" element={<SuporteTecnico />} />
      <Route path="/admin/form-flow/:formId" element={<SmartOpsFormFlowStandalone />} />
      <Route path="/smartops/wa-flow-visualizer" element={<WaFlowVisualizerPage />} />

      {/* Canal de Equipamentos Usados */}
      <Route path="/usados" element={<UsadosList />} />
      <Route path="/usados/meus-anuncios" element={<UsadosMeusAnuncios />} />
      <Route path="/usados/:slug" element={<UsadosDetail />} />

      {/* Social Publisher */}
      <Route path="/social" element={<SocialLayout />}>
        <Route index element={<SocialDashboard />} />
        <Route path="banco" element={<SocialPostsBank />} />
        <Route path="novo" element={<SocialPostEditor />} />
        <Route path="agendamento-massa" element={<SocialBulkScheduler />} />
        <Route path=":id/editar" element={<SocialPostEditor />} />
        <Route path="calendario" element={<SocialCalendar />} />
        <Route path="analytics" element={<SocialAnalytics />} />
        <Route path="flows" element={<SocialFlowsList />} />
        <Route path="flows/novo" element={<SocialFlowEditor />} />
        <Route path="flows/:id" element={<SocialFlowEditor />} />
        <Route path="flows/:id/sessoes" element={<SocialFlowSessions />} />
        <Route path="broadcasts" element={<SocialBroadcasts />} />
        <Route path="sequencias" element={<SocialSequences />} />
        <Route path="contatos" element={<SocialContacts />} />
        <Route path="avaliacoes" element={<SocialReviews />} />
        <Route path="conversas" element={<SocialInbox />} />
        <Route path="post-grupos" element={<PostGrupos />} />
      </Route>

      {/* Alias usado pelo gerador de carrosseis do Sistema A */}
      <Route path="/ferramentas/social-publisher/criar" element={<SocialPostEditor />} />

      {/* Portuguese routes (default) */}
      <Route path="/institucional" element={<KnowledgeBase lang="pt" forcedTab="institucional" />} />
      <Route path="/en/institutional" element={<KnowledgeBase lang="en" forcedTab="institucional" />} />
      <Route path="/es/institucional" element={<KnowledgeBase lang="es" forcedTab="institucional" />} />
      <Route path="/base-conhecimento" element={<KnowledgeBase lang="pt" />} />
      <Route path="/base-conhecimento/calculadora-roi" element={<ROICalculatorPage />} />
      <Route path="/base-conhecimento/calculadora-roi/:slug" element={<ROICalculatorPage />} />
      <Route path="/base-conhecimento/:categoryLetter" element={<KnowledgeBase lang="pt" />} />
      <Route path="/base-conhecimento/:categoryLetter/:contentSlug" element={<KnowledgeBase lang="pt" />} />
      {/* Fallback: slug-only (resolves category and redirects) */}
      <Route path="/base-conhecimento/:slug" element={<KnowledgeArticleRedirect />} />

      {/* SEO-friendly aliases for distributors and events tabs */}
      <Route path="/distribuidores" element={<KnowledgeBase lang="pt" forcedTab="distribuidores" />} />
      <Route path="/distribuidores/:countrySlug" element={<DistributorCountryPage />} />
      <Route path="/distribuidores/:countrySlug/:distSlug" element={<DistributorDetailPage />} />
      <Route path="/eventos" element={<KnowledgeBase lang="pt" forcedTab="eventos" />} />

      {/* Public distributor registration (no auth) */}
      <Route path="/cadastro-distribuidor" element={<PublicDistributorRegister />} />

      {/* Public course enrollment (online/online_ao_vivo/workshop/webinar) */}
      <Route path="/inscricao/:slug" element={<PublicCourseEnrollment />} />

      {/* NPS pós-treinamento (link por token, sem login) */}
      <Route path="/nps/:token" element={<PublicNps />} />

      {/* Portal do profissional para cadastrar/editar seus cursos (link por token, sem login) */}
      <Route path="/portal-cursos/:token" element={<ProfessionalCoursePortal />} />
      <Route path="/portal-profissional" element={<ProfessionalCoursePortal />} />
      <Route path="/kol/:slug" element={<CanonicalProfessionalPageRoute />} />
      <Route path="/beyond/:slug" element={<LegacyProfessionalPageRedirect />} />
      <Route path="/portal-kol" element={<KolTransparencyPortal />} />
      
      {/* English routes */}
      <Route path="/en/knowledge-base" element={<KnowledgeBase lang="en" />} />
      <Route path="/en/knowledge-base/roi-calculator" element={<ROICalculatorPage />} />
      <Route path="/en/knowledge-base/roi-calculator/:slug" element={<ROICalculatorPage />} />
      <Route path="/en/knowledge-base/:categoryLetter" element={<KnowledgeBase lang="en" />} />
      <Route path="/en/knowledge-base/:categoryLetter/:contentSlug" element={<KnowledgeBase lang="en" />} />
      <Route path="/en/knowledge-base/:slug" element={<KnowledgeArticleRedirect />} />
      
      {/* Spanish routes */}
      <Route path="/es/base-conocimiento" element={<KnowledgeBase lang="es" />} />
      <Route path="/es/base-conocimiento/calculadora-roi" element={<ROICalculatorPage />} />
      <Route path="/es/base-conocimiento/calculadora-roi/:slug" element={<ROICalculatorPage />} />
      <Route path="/es/base-conocimiento/:categoryLetter" element={<KnowledgeBase lang="es" />} />
      <Route path="/es/base-conocimiento/:categoryLetter/:contentSlug" element={<KnowledgeBase lang="es" />} />
      <Route path="/es/base-conocimiento/:slug" element={<KnowledgeArticleRedirect />} />
      
      <Route path="/produtos/:slug" element={<ProductPage />} />
      <Route path="/depoimentos/:slug" element={<TestimonialPage />} />
      <Route path="/categorias/:slug" element={<CategoryPage />} />
      <Route path="/sobre" element={<About />} />
      <Route path="/docs/:filename" element={<DocumentProxyRoute />} />
      
      {/* Exemplo de página da Categoria F */}
      <Route path="/exemplo-parametros" element={<ParameterPageExample />} />
      
      {/* Redirect para resinas usando slug ou ID */}
      <Route path="/resinas/:slug" element={<ResinRedirect />} />
      
      {/* Dra. L.I.A. embed route (no header/footer for iframe) */}
      <Route path="/embed/dra-lia" element={<AgentEmbed />} />
      <Route path="/embed/treinamentos" element={<Navigate to="/agenda" replace />} />
      <Route path="/agenda" element={<AgendaPublica variant="presencial" />} />
      <Route path="/agenda/online" element={<AgendaPublica variant="online" />} />

      {/* TV do congresso: agenda de demonstrações (acesso externo, sem login) */}
      <Route path="/agenda-tv/:slug" element={<EventAgendaTV />} />

      {/* Autoagendamento dos KOLs do congresso (link compartilhável, sem login) */}
      <Route path="/agenda-kol/:eventId" element={<EventSpeakerBooking />} />

      {/* Landing page pública da agenda do congresso (QR Code / vendedores) */}
      <Route path="/evento/:slug" element={<EventPublicAgenda />} />

      {/* Comunidade BEYOND DIGITAL: página pública de participação (só abre ao público depois de publicada) */}
      <Route path="/beyond-digital" element={<BeyondDigital />} />
      <Route path="/CIPRO" element={<EventPublicAgenda term="CIPRO" />} />
      <Route path="/cipro" element={<EventPublicAgenda term="CIPRO" />} />


      
      {/* Public forms */}
      <Route path="/f/:slug" element={<PublicFormPage />} />

      {/* Sorteios de eventos */}
      <Route path="/sorteio/:slug" element={<PublicRaffle />} />


      {/* Public landing pages (per-form) */}
      <Route path="/lp/:slug" element={<PublicLandingPage />} />

      {/* Link na bio */}
      <Route path="/linkbio" element={<PublicBioPage main />} />
      <Route path="/bio/:slug" element={<PublicBioPage />} />
      
      {/* Support Resources / Product Catalog (Category G) */}
      <Route path="/support-resources" element={<SupportResources />} />
      
      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
    </ChunkErrorBoundary>

    {/* Page view tracking */}
    <PageTracker />

    {/* Dra. L.I.A. floating widget — shown on all pages except admin and embed */}
    <DraLIAGlobal />

    {/* Global footer — hidden on admin and embed routes */}
    <FooterGlobal />

    {/* Persistent batch runner UI — survives route changes */}
    <ReformatBatchGlobal />
  </>
);

function ReformatBatchGlobal() {
  const { pathname, search } = useLocation();
  if (pathname.startsWith('/embed') || search.includes('embed=1')) return null;
  return <ReformatBatchWidget />;
}

// Only render the floating widget outside admin and embed routes
function DraLIAGlobal() {
  const { pathname, search } = useLocation();
  if (search.includes('embed=1') || pathname.startsWith('/admin') || pathname.startsWith('/embed') || pathname.startsWith('/social') || pathname.startsWith('/agenda') || pathname.startsWith('/ferramentas') || pathname.startsWith('/lp') || pathname.startsWith('/bio') || pathname.startsWith('/proposta/') || pathname === '/beyond-digital' || pathname === '/linkbio' || /^\/turma\d+$/i.test(pathname)) return null;
  return (
    <ChunkErrorBoundary>
      <Suspense fallback={null}>
        <DraLIA />
      </Suspense>
    </ChunkErrorBoundary>
  );
}

function FooterGlobal() {
  const { pathname, search } = useLocation();
  if (search.includes('embed=1') || pathname.startsWith('/admin') || pathname.startsWith('/embed') || pathname.startsWith('/social') || pathname.startsWith('/agenda') || pathname.startsWith('/ferramentas') || pathname.startsWith('/lp') || pathname.startsWith('/bio') || pathname.startsWith('/proposta/') || pathname === '/beyond-digital' || pathname === '/linkbio' || /^\/turma\d+$/i.test(pathname)) return null;
  return <Footer />;
}

export default App;
