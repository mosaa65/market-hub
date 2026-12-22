import { useEffect, useState } from "react";
import { loadStatementCompany } from "@/lib/statements/company";
import { getCompanyCurrencySymbol } from "@/lib/format";

export interface ReportCompanyInfo {
  companyName: string;
  currencySymbol: string;
  loading: boolean;
}

/**
 * اسم المنشأة وعملتها من إعداداتها. لا اسم افتراضي ثابت: قبل التحميل أو عند تعذره
 * يبقى الاسم فارغًا بدل طباعة اسم منشأة أخرى في ترويسة تقرير العميل.
 */
export function useReportCompanyInfo(): ReportCompanyInfo {
  const [info, setInfo] = useState<ReportCompanyInfo>({
    companyName: "",
    currencySymbol: getCompanyCurrencySymbol(),
    loading: true,
  });

  useEffect(() => {
    let active = true;
    loadStatementCompany()
      .then((company) => {
        if (active) {
          setInfo({
            companyName: company.name || "",
            currencySymbol: company.currencySymbol || getCompanyCurrencySymbol(),
            loading: false,
          });
        }
      })
      .catch(() => {
        if (active) {
          setInfo((prev) => ({ ...prev, loading: false }));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return info;
}
