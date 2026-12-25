/**
 * StatementDateControls — مكوّن التاريخ في شاشات الكشوفات.
 *
 * صار غلافًا لمنتقي الفترة المشترك `PeriodControl` الذي تستخدمه التقارير أيضًا،
 * فتظهر الكشوفات والتقارير بمنتقي فترة واحد. الواجهة والسلوك كما كانا تمامًا.
 */
export {
  PeriodControl as StatementDateControls,
  type PeriodControlProps as StatementDateControlsProps,
} from "@/components/ui/period-control";
