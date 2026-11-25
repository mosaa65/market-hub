"use client";

import * as React from "react";
import {
  VortexCustomerDetailsSheet,
  type CustomerDetailItem,
  type CustomerMovementActivity,
  type CustodyBalanceItem,
  type CustodyMoneyItem,
} from "@/components/vortex-ui";

export type CustomerDetailRecord = CustomerDetailItem;
export type CustomerActivityRecord = CustomerMovementActivity;

export interface CustomerDetailSheetProps {
  customer: CustomerDetailRecord;
  balance: number;
  activity: CustomerActivityRecord[];
  lang?: "ar" | "en";
  onClose: () => void;
  onPayment: () => void;
  onStatement: () => void;
  onNewSale: () => void;
  onViewProfile?: () => void;
  onEdit?: () => void;
  onSendSMS?: () => void;
  custodyBalances?: CustodyBalanceItem[];
  custodyMoney?: CustodyMoneyItem[];
  onOpenMillingStatement?: () => void;
  onOpenInvoice?: (invoiceNumber: string) => void;
}

export function CustomerDetailSheet({
  customer,
  balance,
  activity,
  onClose,
  onPayment,
  onStatement,
  onNewSale,
  onViewProfile,
  onEdit,
  onSendSMS,
  custodyBalances = [],
  custodyMoney = [],
  onOpenMillingStatement,
  onOpenInvoice,
}: CustomerDetailSheetProps) {
  return (
    <VortexCustomerDetailsSheet
      open={Boolean(customer)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      customer={customer}
      balance={balance}
      activity={activity}
      custodyBalances={custodyBalances}
      custodyMoney={custodyMoney}
      onPayment={onPayment}
      onStatement={onStatement}
      onNewSale={onNewSale}
      onViewProfile={onViewProfile}
      onEdit={onEdit}
      onSendSMS={onSendSMS}
      onOpenMillingStatement={onOpenMillingStatement}
      onOpenInvoice={onOpenInvoice}
    />
  );
}
