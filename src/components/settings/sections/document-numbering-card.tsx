import { DocumentNumberingSection } from "./document-numbering-section";

interface DocumentNumberingCardProps {
  isAr: boolean;
  canEdit: boolean;
}

export function DocumentNumberingCard({ isAr, canEdit }: DocumentNumberingCardProps) {
  return <DocumentNumberingSection canEdit={canEdit} lang={isAr ? "ar" : "en"} />;
}
