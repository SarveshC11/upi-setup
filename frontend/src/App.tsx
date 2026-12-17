import { lazy, Suspense, useEffect, useState } from "react"
import { Building2Icon, SmartphoneIcon } from "lucide-react"

import { AppPage } from "@/components/app/app-page"
import { SafePayLogo } from "@/components/app/phone-chrome"

// The dashboard and the old rules console are only loaded when opened (keeps the phone app light).
const Dashboard = lazy(() => import("@/components/admin/dashboard").then((m) => ({ default: m.Dashboard })))
const LegacyApp = lazy(() => import("@/components/legacy/legacy-app").then((m) => ({ default: m.LegacyApp })))

type Route = "app" | "admin" | "rules"

const routeFromHash = (): Route => {
  const h = location.hash.replace(/^#\/?/, "")
  return h.startsWith("admin") ? "admin" : h.startsWith("rules") ? "rules" : "app"
}

function TopNav({ route }: { route: Route }) {
  const tab = (r: Route, label: string, Icon: typeof SmartphoneIcon) => (
    <a href={`#/${r}`}
      className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-medium transition ${
        route === r ? "bg-[#e8f0fe] text-[#1967d2]" : "text-[#5f6368] hover:bg-[#f1f3f4]"}`}>
      <Icon className="size-4" /> {label}
    </a>
  )
  return (
    <header className={`sticky top-0 z-30 border-b border-[#dadce0] bg-white/90 backdrop-blur ${route === "app" ? "hidden sm:block" : ""}`}>
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-3 px-5 font-[Roboto_Variable,Roboto,sans-serif]">
        <SafePayLogo size={26} />
        <div className="leading-tight">
          <div className="text-[15px] font-medium text-[#202124]">SafePay</div>
          <div className="text-[11px] text-[#5f6368]">UPI scam protection · research demo on synthetic data</div>
        </div>
        <nav className="ml-6 flex gap-1">
          {tab("app", "UPI app", SmartphoneIcon)}
          {tab("admin", "Bank admin dashboard", Building2Icon)}
        </nav>
        <a href="#/rules" className="ml-auto text-[12px] text-[#5f6368] hover:underline">Old rules console</a>
      </div>
    </header>
  )
}

export function App() {
  const [route, setRoute] = useState<Route>(routeFromHash)
  useEffect(() => {
    const on = () => setRoute(routeFromHash())
    window.addEventListener("hashchange", on)
    return () => window.removeEventListener("hashchange", on)
  }, [])
  useEffect(() => {
    document.title = route === "admin" ? "SafePay · Bank admin dashboard" : route === "rules" ? "Step-up rules console" : "SafePay"
  }, [route])

  return (
    <div className={`min-h-svh ${route === "rules" ? "" : "bg-[#f8f9fa]"}`}>
      <TopNav route={route} />
      <Suspense fallback={<div className="p-10 text-center text-sm text-[#5f6368]">Loading…</div>}>
        {route === "app" && <AppPage onOpenDashboard={() => { location.hash = "#/admin" }} />}
        {route === "admin" && <Dashboard />}
        {route === "rules" && <LegacyApp />}
      </Suspense>
    </div>
  )
}

export default App
