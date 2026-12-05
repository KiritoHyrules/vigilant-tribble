import { useState } from "react"
import { createRoot } from "react-dom/client"
import { createDocumentProject, editDocumentVersion } from "../../src/data/document-api"
import { DocumentWorkspace } from "../../src/views/DocumentWorkspace"
import { ReviewWorkspace } from "../../src/views/ReviewWorkspace"
import { SubsanationView } from "../../src/views/SubsanationView"
import "../../src/index.css"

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

const mode = new URLSearchParams(location.search)
const wired = mode.has("wired")

function Fixture() {
  const [draft, setDraft] = useState<unknown>()
  if (mode.has("register")) return (
    <DocumentWorkspace
      registrationCaseId={props.apiSelection.caseId}
      caseReference={props.caseReference}
      onBack={props.onBack}
      onCreateProject={wired ? createDocumentProject : undefined}
    />
  )
  if (mode.has("edit")) return (
    <DocumentWorkspace {...props} onEditVersion={wired ? editDocumentVersion : undefined} />
  )
  return (
    <>
      {mode.has("subsanation") ? (
        <SubsanationView
          {...props}
          subsanationCandidate={mode.has("candidate") ? {
            observations: [
              { id: "obs-42", text: "Completar el antecedente y justificar el alcance." },
              { id: "obs-71", text: "Revisar conclusión." },
            ],
            onPrepare: wired ? async ({ pdf, ...draft }) => {
              setDraft({ ...draft, pdf: { name: pdf.name, text: await pdf.text() } })
            } : undefined,
          } : undefined}
        />
      ) : (
        <ReviewWorkspace
          {...props}
          reviewCandidate={mode.has("candidate") ? {
            taskId: "review-72",
            stage: mode.has("vocal") ? "vocal" : "reviewer",
            onPrepare: wired ? async (value) => setDraft(value) : undefined,
          } : undefined}
        />
      )}
      {draft !== undefined && <pre data-testid="draft">{JSON.stringify(draft)}</pre>}
    </>
  )
}

createRoot(document.getElementById("root")!).render(<Fixture />)
