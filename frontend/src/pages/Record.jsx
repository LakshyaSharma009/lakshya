// Record data: large tiles for the data-entry jobs, each a phone-first screen.
import { Suspense, lazy } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useRouter } from "../App.jsx";
import { useT } from "../i18n.jsx";
import { SkeletonBlock } from "../ui.jsx";

const SCREENS = {
  delivery: lazy(() => import("./record/Delivery.jsx")),
  sowing: lazy(() => import("./record/Sowing.jsx")),
  visit: lazy(() => import("./record/Visit.jsx")),
  import: lazy(() => import("./record/Import.jsx")),
  members: lazy(() => import("./record/Members.jsx")),
  settings: lazy(() => import("./record/Settings.jsx")),
  whatsapp: lazy(() => import("./record/WhatsApp.jsx")),
};
const ORDER = ["delivery", "sowing", "visit", "import", "members", "settings", "whatsapp"];

export default function Record() {
  const { path } = useRouter();
  const { t } = useT();
  const key = path.split("/")[2];
  const Screen = SCREENS[key];
  if (!key) {
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1 className="page-title">{t("record.title")}</h1>
            <p className="page-sub">{t("record.sub")}</p>
          </div>
        </div>
        <nav className="tiles" aria-label={t("record.title")}>
          {ORDER.map((k) => (
            <Link key={k} to={`/record/${k}`} className={`tile ${k === "delivery" ? "main-tile" : ""}`}>
              <span className="tile-title">{t(`record.${k}`)}</span>
              <span className="tile-body">{t(`record.${k}.body`)}</span>
            </Link>
          ))}
        </nav>
      </div>
    );
  }
  if (!Screen) {
    return (
      <div className="state">
        <div className="state-title">{t("shell.notFound")}</div>
        <Link to="/record" className="btn">{t("record.title")}</Link>
      </div>
    );
  }
  return (
    <div className="page">
      <div><Link to="/record" className="btn ghost" style={{ paddingLeft: 6 }}><ArrowLeft size={18} aria-hidden="true" />{t("record.title")}</Link></div>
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
