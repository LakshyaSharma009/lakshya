// Data-entry screens. Each has its own sidebar item; /record itself redirects to Members (see App.jsx).
import { Suspense, lazy } from "react";
import { Link, useRouter } from "../App.jsx";
import { useT } from "../i18n.jsx";
import { SkeletonBlock } from "../ui.jsx";

const SCREENS = {
  delivery: lazy(() => import("./record/Delivery.jsx")),
  sowing: lazy(() => import("./record/Sowing.jsx")),
  visit: lazy(() => import("./record/Visit.jsx")),
  import: lazy(() => import("./record/Import.jsx")),
  members: lazy(() => import("./record/Members.jsx")),
  whatsapp: lazy(() => import("./record/WhatsApp.jsx")),
};

export default function Record() {
  const { path } = useRouter();
  const { t } = useT();
  const Screen = SCREENS[path.split("/")[2]];
  if (!Screen) {
    return (
      <div className="state">
        <div className="state-title">{t("shell.notFound")}</div>
        <Link to="/" className="btn">{t("nav.home")}</Link>
      </div>
    );
  }
  return (
    <div className="page">
      <Suspense fallback={<SkeletonBlock lines={6} h={30} />}><Screen /></Suspense>
    </div>
  );
}

/** Page heading for a Record data screen. */
export function RecordHead({ title, sub, right }) {
  return (
    <div className="page-head">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {right}
    </div>
  );
}
