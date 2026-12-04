import { createRoot } from "react-dom/client"
import { ReviewWorkspace } from "../../src/views/ReviewWorkspace"
import { SubsanationView } from "../../src/views/SubsanationView"

const props = {
  apiSelection: {
    caseId: "6dc74b41-74de-4462-8e0f-812ff28f6d7a",
    projectId: "be093452-05ef-46ce-91f8-385a58696aa0",
    versionId: "a04784bd-3322-4bb0-bc63-cf8d4ebc4200",
  },
  caseReference: "Expediente ficticio",
  sha256: "01".repeat(32),
  editRevision: 0,
  onBack: () => history.back(),
}

createRoot(document.getElementById("root")!).render(
  location.search === "?subsanation" ? (
    <SubsanationView {...props} />
  ) : (
    <ReviewWorkspace {...props} />
  ),
)
