import type { ReportDefinition } from "@/lib/reports/types";
import { SaveReportButton } from "./save-report-button";
import { SavedReportsMenu } from "./saved-reports-menu";
import { useSavedReportControls } from "./use-saved-reports";

/** زر الحفظ وقائمة «تقاريري المحفوظة» في رأس كل تقرير. */
export function SavedReportControls({ definition }: { definition: ReportDefinition }) {
  const controls = useSavedReportControls(definition);
  if (!controls.enabled) return null;
  return (
    <div className="flex items-center gap-1.5 print:hidden">
      <SavedReportsMenu
        reports={controls.reports}
        active={controls.active}
        saving={controls.saving}
        onOpen={(saved) => controls.open(saved)}
        onUpdate={(saved, patch) => controls.update(saved, patch)}
        onDelete={(saved) => controls.remove(saved)}
      />
      <SaveReportButton
        reportTitle={definition.titleAr}
        reports={controls.reports}
        active={controls.active}
        modified={controls.modified}
        saving={controls.saving}
        onSaveNew={(values) => controls.saveNew(values)}
        onSaveChanges={() => controls.saveChanges()}
      />
    </div>
  );
}
