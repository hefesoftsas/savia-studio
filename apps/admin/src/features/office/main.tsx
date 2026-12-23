import { createRoot } from "react-dom/client";
import { OfficePage } from "./office-page";
import "./office.css";
// One engine per document. This entry never initializes the admin PWA.
import { DocumentReader } from "./document-reader";
const key = location.hash.match(/^#read-([0-9a-f-]{36})$/)?.[1];
createRoot(document.getElementById("root")!).render(
  key ? <DocumentReader channel={key} /> : <OfficePage />,
);
