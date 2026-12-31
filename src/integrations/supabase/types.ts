export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  public: {
    Tables: {
      audit_logs: {
        Row: {
          action: string;
          actor_id: string | null;
          created_at: string;
          entity_id: string | null;
          entity_type: string;
          id: string;
          payload: Json | null;
        };
        Insert: {
          action: string;
          actor_id?: string | null;
          created_at?: string;
          entity_id?: string | null;
          entity_type: string;
          id?: string;
          payload?: Json | null;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          created_at?: string;
          entity_id?: string | null;
          entity_type?: string;
          id?: string;
          payload?: Json | null;
        };
        Relationships: [];
      };
      brands: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          name_ar: string | null;
        };
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          name_ar?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          name_ar?: string | null;
        };
        Relationships: [];
      };
      categories: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          name_ar: string | null;
          parent_id: string | null;
        };
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          name_ar?: string | null;
          parent_id?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          name_ar?: string | null;
          parent_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "categories_parent_id_fkey";
            columns: ["parent_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
        ];
      };
      company_settings: {
        Row: {
          address: string | null;
          allow_negative_custody_delivery: boolean;
          allow_negative_production: boolean;
          allow_negative_sales: boolean;
          allow_negative_milling_fuel: boolean;
          barcode_enabled: boolean;
          currency: string;
          currency_symbol: string;
          email: string | null;
          id: number;
          invoice_prefix: string;
          invoice_currency_enabled: boolean;
          invoice_number_digits: number;
          invoice_number_period: string;
          legal_name: string | null;
          logo_url: string | null;
          name: string;
          phone: string | null;
          purchase_invoice_prefix: string;
          tax_number: string | null;
          tax_rate: number;
          updated_at: string;
        };
        Insert: {
          address?: string | null;
          allow_negative_custody_delivery?: boolean;
          allow_negative_production?: boolean;
          allow_negative_sales?: boolean;
          allow_negative_milling_fuel?: boolean;
          barcode_enabled?: boolean;
          currency?: string;
          currency_symbol?: string;
          email?: string | null;
          id?: number;
          invoice_prefix?: string;
          invoice_currency_enabled?: boolean;
          invoice_number_digits?: number;
          invoice_number_period?: string;
          legal_name?: string | null;
          logo_url?: string | null;
          name?: string;
          phone?: string | null;
          purchase_invoice_prefix?: string;
          tax_number?: string | null;
          tax_rate?: number;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          allow_negative_custody_delivery?: boolean;
          allow_negative_production?: boolean;
          allow_negative_sales?: boolean;
          allow_negative_milling_fuel?: boolean;
          barcode_enabled?: boolean;
          currency?: string;
          currency_symbol?: string;
          email?: string | null;
          id?: number;
          invoice_prefix?: string;
          invoice_currency_enabled?: boolean;
          invoice_number_digits?: number;
          invoice_number_period?: string;
          legal_name?: string | null;
          logo_url?: string | null;
          name?: string;
          phone?: string | null;
          purchase_invoice_prefix?: string;
          tax_number?: string | null;
          tax_rate?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      customer_payment_splits: {
        Row: {
          amount: number;
          created_at: string;
          created_by: string | null;
          customer_id: string | null;
          id: string;
          invoice_id: string | null;
          method: Database["public"]["Enums"]["payment_method"];
          occurred_at: string;
          payment_id: string | null;
        };
        Insert: {
          amount: number;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string | null;
          id?: string;
          invoice_id?: string | null;
          method: Database["public"]["Enums"]["payment_method"];
          occurred_at?: string;
          payment_id?: string | null;
        };
        Update: {
          amount?: number;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string | null;
          id?: string;
          invoice_id?: string | null;
          method?: Database["public"]["Enums"]["payment_method"];
          occurred_at?: string;
          payment_id?: string | null;
        };
        Relationships: [];
      };
      customer_payments: {
        Row: {
          amount: number;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          id: string;
          invoice_id: string | null;
          note: string | null;
          payment_date: string;
          payment_method: Database["public"]["Enums"]["payment_method"];
          updated_at: string;
        };
        Insert: {
          amount: number;
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          id?: string;
          invoice_id?: string | null;
          note?: string | null;
          payment_date?: string;
          payment_method?: Database["public"]["Enums"]["payment_method"];
          updated_at?: string;
        };
        Update: {
          amount?: number;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          id?: string;
          invoice_id?: string | null;
          note?: string | null;
          payment_date?: string;
          payment_method?: Database["public"]["Enums"]["payment_method"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_payments_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customer_payments_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: false;
            referencedRelation: "sales_invoices";
            referencedColumns: ["id"];
          },
        ];
      };
      customers: {
        Row: {
          address: string | null;
          balance: number;
          created_at: string;
          credit_limit: number;
          email: string | null;
          id: string;
          is_active: boolean;
          is_system: boolean;
          loyalty_points: number;
          name: string;
          phone: string | null;
          system_key: string | null;
          updated_at: string;
        };
        Insert: {
          address?: string | null;
          balance?: number;
          created_at?: string;
          credit_limit?: number;
          email?: string | null;
          id?: string;
          is_active?: boolean;
          is_system?: boolean;
          loyalty_points?: number;
          name: string;
          phone?: string | null;
          system_key?: string | null;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          balance?: number;
          created_at?: string;
          credit_limit?: number;
          email?: string | null;
          id?: string;
          is_active?: boolean;
          is_system?: boolean;
          loyalty_points?: number;
          name?: string;
          phone?: string | null;
          system_key?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      expense_categories: {
        Row: {
          account_id: string;
          created_at: string;
          id: string;
          is_active: boolean;
          name: string;
          name_ar: string | null;
          notes: string | null;
          sort_order: number;
        };
        Insert: {
          account_id: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          name: string;
          name_ar?: string | null;
          notes?: string | null;
          sort_order?: number;
        };
        Update: {
          account_id?: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          name?: string;
          name_ar?: string | null;
          notes?: string | null;
          sort_order?: number;
        };
        Relationships: [];
      };
      expenses: {
        Row: {
          amount: number;
          category_id: string | null;
          created_at: string;
          created_by: string | null;
          expense_date: string;
          id: string;
          note: string | null;
          payment_method: Database["public"]["Enums"]["payment_method"];
          updated_at: string;
        };
        Insert: {
          amount: number;
          category_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          expense_date?: string;
          id?: string;
          note?: string | null;
          payment_method?: Database["public"]["Enums"]["payment_method"];
          updated_at?: string;
        };
        Update: {
          amount?: number;
          category_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          expense_date?: string;
          id?: string;
          note?: string | null;
          payment_method?: Database["public"]["Enums"]["payment_method"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "expenses_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "expense_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      inventory: {
        Row: {
          id: string;
          product_id: string;
          quantity: number;
          updated_at: string;
          warehouse_id: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          quantity?: number;
          updated_at?: string;
          warehouse_id: string;
        };
        Update: {
          id?: string;
          product_id?: string;
          quantity?: number;
          updated_at?: string;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "inventory_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inventory_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      loyalty_transactions: {
        Row: {
          created_at: string;
          created_by: string | null;
          customer_id: string;
          id: string;
          kind: string;
          note: string | null;
          points: number;
          reference_id: string | null;
          reference_type: string | null;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          id?: string;
          kind: string;
          note?: string | null;
          points: number;
          reference_id?: string | null;
          reference_type?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          id?: string;
          kind?: string;
          note?: string | null;
          points?: number;
          reference_id?: string | null;
          reference_type?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "loyalty_transactions_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
        ];
      };
      backup_jobs: {
        Row: {
          id: string;
          kind: string;
          status: string;
          target_file: string | null;
          note: string | null;
          requested_by: string | null;
          requested_by_name: string | null;
          requested_at: string;
          started_at: string | null;
          finished_at: string | null;
          phase: string | null;
          backup_log_id: string | null;
          result: Json | null;
          error_message: string | null;
        };
        Insert: {
          id?: string;
          kind?: string;
          status?: string;
          target_file?: string | null;
          note?: string | null;
          requested_by?: string | null;
          requested_by_name?: string | null;
          requested_at?: string;
          started_at?: string | null;
          finished_at?: string | null;
          phase?: string | null;
          backup_log_id?: string | null;
          result?: Json | null;
          error_message?: string | null;
        };
        Update: {
          id?: string;
          kind?: string;
          status?: string;
          target_file?: string | null;
          note?: string | null;
          requested_by?: string | null;
          requested_by_name?: string | null;
          requested_at?: string;
          started_at?: string | null;
          finished_at?: string | null;
          phase?: string | null;
          backup_log_id?: string | null;
          result?: Json | null;
          error_message?: string | null;
        };
        Relationships: [];
      };
      backup_logs: {
        Row: {
          id: string;
          tenant_id: string;
          actor_id: string | null;
          actor_name: string;
          action_type: string;
          storage_type: string;
          status: string;
          file_name: string;
          file_size_bytes: number;
          metadata: Json | null;
          error_message: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id?: string;
          actor_id?: string | null;
          actor_name?: string;
          action_type?: string;
          storage_type?: string;
          status?: string;
          file_name?: string;
          file_size_bytes?: number;
          metadata?: Json | null;
          error_message?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          actor_id?: string | null;
          actor_name?: string;
          action_type?: string;
          storage_type?: string;
          status?: string;
          file_name?: string;
          file_size_bytes?: number;
          metadata?: Json | null;
          error_message?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      backup_settings: {
        Row: {
          id: number;
          schedule_enabled: boolean;
          frequency: string;
          execution_time: string;
          timezone: string;
          weekly_day: number;
          retention_count: number | null;
          destination: string;
          alerts_enabled: boolean;
          stale_after_hours: number;
          updated_by: string | null;
          updated_at: string;
        };
        Insert: {
          id?: number;
          schedule_enabled?: boolean;
          frequency?: string;
          execution_time?: string;
          timezone?: string;
          weekly_day?: number;
          retention_count?: number | null;
          destination?: string;
          alerts_enabled?: boolean;
          stale_after_hours?: number;
          updated_by?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: number;
          schedule_enabled?: boolean;
          frequency?: string;
          execution_time?: string;
          timezone?: string;
          weekly_day?: number;
          retention_count?: number | null;
          destination?: string;
          alerts_enabled?: boolean;
          stale_after_hours?: number;
          updated_by?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      backup_worker_status: {
        Row: {
          id: number;
          worker_version: string | null;
          hostname: string | null;
          started_at: string | null;
          checked_at: string;
          running: boolean;
          current_job_id: string | null;
          phase: string | null;
          phase_started_at: string | null;
          settings_source: string | null;
          effective_config: Json;
          next_run_at: string | null;
          last_success_at: string | null;
          last_failure_at: string | null;
          last_error: string | null;
          package_count: number | null;
          package_bytes: number | null;
          disk_free_bytes: number | null;
          disk_total_bytes: number | null;
          pg_dump_version: string | null;
          encryption_key_source: string | null;
          capabilities: Json;
        };
        Insert: {
          id?: number;
          worker_version?: string | null;
          hostname?: string | null;
          started_at?: string | null;
          checked_at?: string;
          running?: boolean;
          current_job_id?: string | null;
          phase?: string | null;
          phase_started_at?: string | null;
          settings_source?: string | null;
          effective_config?: Json;
          next_run_at?: string | null;
          last_success_at?: string | null;
          last_failure_at?: string | null;
          last_error?: string | null;
          package_count?: number | null;
          package_bytes?: number | null;
          disk_free_bytes?: number | null;
          disk_total_bytes?: number | null;
          pg_dump_version?: string | null;
          encryption_key_source?: string | null;
          capabilities?: Json;
        };
        Update: {
          id?: number;
          worker_version?: string | null;
          hostname?: string | null;
          started_at?: string | null;
          checked_at?: string;
          running?: boolean;
          current_job_id?: string | null;
          phase?: string | null;
          phase_started_at?: string | null;
          settings_source?: string | null;
          effective_config?: Json;
          next_run_at?: string | null;
          last_success_at?: string | null;
          last_failure_at?: string | null;
          last_error?: string | null;
          package_count?: number | null;
          package_bytes?: number | null;
          disk_free_bytes?: number | null;
          disk_total_bytes?: number | null;
          pg_dump_version?: string | null;
          encryption_key_source?: string | null;
          capabilities?: Json;
        };
        Relationships: [];
      };
      payment_due_reminders: {
        Row: {
          amount: number;
          amount_mode: string;
          baseline_paid: number;
          cancelled_at: string | null;
          completed_at: string | null;
          completed_by: string | null;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          due_date: string;
          id: string;
          invoice_total: number;
          last_reminded_at: string | null;
          note: string | null;
          reminded_count: number;
          rescheduled_count: number;
          sales_invoice_id: string;
          source_document_id: string | null;
          source_document_number: string | null;
          source_kind: string;
          status: string;
          updated_at: string;
        };
        Insert: {
          amount: number;
          amount_mode?: string;
          baseline_paid?: number;
          cancelled_at?: string | null;
          completed_at?: string | null;
          completed_by?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          due_date: string;
          id?: string;
          invoice_total?: number;
          last_reminded_at?: string | null;
          note?: string | null;
          reminded_count?: number;
          rescheduled_count?: number;
          sales_invoice_id: string;
          source_document_id?: string | null;
          source_document_number?: string | null;
          source_kind?: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          amount_mode?: string;
          baseline_paid?: number;
          cancelled_at?: string | null;
          completed_at?: string | null;
          completed_by?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          due_date?: string;
          id?: string;
          invoice_total?: number;
          last_reminded_at?: string | null;
          note?: string | null;
          reminded_count?: number;
          rescheduled_count?: number;
          sales_invoice_id?: string;
          source_document_id?: string | null;
          source_document_number?: string | null;
          source_kind?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      product_batches: {
        Row: {
          batch_number: string;
          created_at: string;
          created_by: string | null;
          expiry_date: string | null;
          id: string;
          note: string | null;
          product_id: string;
          quantity: number;
          unit_cost: number;
          updated_at: string;
          warehouse_id: string;
        };
        Insert: {
          batch_number: string;
          created_at?: string;
          created_by?: string | null;
          expiry_date?: string | null;
          id?: string;
          note?: string | null;
          product_id: string;
          quantity?: number;
          unit_cost?: number;
          updated_at?: string;
          warehouse_id: string;
        };
        Update: {
          batch_number?: string;
          created_at?: string;
          created_by?: string | null;
          expiry_date?: string | null;
          id?: string;
          note?: string | null;
          product_id?: string;
          quantity?: number;
          unit_cost?: number;
          updated_at?: string;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "product_batches_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "product_batches_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      product_uom_barcodes: {
        Row: {
          barcode: string;
          company_id: number;
          created_at: string;
          id: string;
          is_active: boolean;
          is_primary: boolean;
          product_id: string;
          product_uom_id: string;
        };
        Insert: {
          barcode: string;
          company_id?: number;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          is_primary?: boolean;
          product_id: string;
          product_uom_id: string;
        };
        Update: {
          barcode?: string;
          company_id?: number;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          is_primary?: boolean;
          product_id?: string;
          product_uom_id?: string;
        };
        Relationships: [];
      };
      product_uom_prices: {
        Row: {
          company_id: number;
          id: string;
          product_id: string;
          product_uom_id: string;
          purchase_price: number | null;
          sale_price: number | null;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          company_id?: number;
          id?: string;
          product_id: string;
          product_uom_id: string;
          purchase_price?: number | null;
          sale_price?: number | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          company_id?: number;
          id?: string;
          product_id?: string;
          product_uom_id?: string;
          purchase_price?: number | null;
          sale_price?: number | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      product_uoms: {
        Row: {
          can_purchase: boolean;
          can_sell: boolean;
          conversion_basis: string;
          conversion_note: string | null;
          created_at: string;
          factor_to_base: number;
          id: string;
          is_active: boolean;
          is_base: boolean;
          is_default_purchase: boolean;
          is_default_sale: boolean;
          product_id: string;
          quantity_increment: number;
          unit_id: string;
          updated_at: string;
        };
        Insert: {
          can_purchase?: boolean;
          can_sell?: boolean;
          conversion_basis?: string;
          conversion_note?: string | null;
          created_at?: string;
          factor_to_base: number;
          id?: string;
          is_active?: boolean;
          is_base?: boolean;
          is_default_purchase?: boolean;
          is_default_sale?: boolean;
          product_id: string;
          quantity_increment?: number;
          unit_id: string;
          updated_at?: string;
        };
        Update: {
          can_purchase?: boolean;
          can_sell?: boolean;
          conversion_basis?: string;
          conversion_note?: string | null;
          created_at?: string;
          factor_to_base?: number;
          id?: string;
          is_active?: boolean;
          is_base?: boolean;
          is_default_purchase?: boolean;
          is_default_sale?: boolean;
          product_id?: string;
          quantity_increment?: number;
          unit_id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      products: {
        Row: {
          barcode: string | null;
          brand_id: string | null;
          category_id: string | null;
          cost_price: number;
          created_at: string;
          description: string | null;
          id: string;
          image_url: string | null;
          is_active: boolean;
          min_stock: number;
          name: string;
          name_ar: string | null;
          package_weight_kg: number | null;
          sale_price: number;
          sku: string | null;
          tax_rate: number;
          track_expiry: boolean;
          unit_id: string | null;
          updated_at: string;
        };
        Insert: {
          barcode?: string | null;
          brand_id?: string | null;
          category_id?: string | null;
          cost_price?: number;
          created_at?: string;
          description?: string | null;
          id?: string;
          image_url?: string | null;
          is_active?: boolean;
          min_stock?: number;
          name: string;
          name_ar?: string | null;
          package_weight_kg?: number | null;
          sale_price?: number;
          sku?: string | null;
          tax_rate?: number;
          track_expiry?: boolean;
          unit_id?: string | null;
          updated_at?: string;
        };
        Update: {
          barcode?: string | null;
          brand_id?: string | null;
          category_id?: string | null;
          cost_price?: number;
          created_at?: string;
          description?: string | null;
          id?: string;
          image_url?: string | null;
          is_active?: boolean;
          min_stock?: number;
          name?: string;
          name_ar?: string | null;
          package_weight_kg?: number | null;
          sale_price?: number;
          sku?: string | null;
          tax_rate?: number;
          track_expiry?: boolean;
          unit_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "products_brand_id_fkey";
            columns: ["brand_id"];
            isOneToOne: false;
            referencedRelation: "brands";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "products_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "products_unit_id_fkey";
            columns: ["unit_id"];
            isOneToOne: false;
            referencedRelation: "units";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          created_at: string;
          full_name: string | null;
          id: string;
          is_active: boolean;
          language: string;
          phone: string | null;
          theme: string;
          updated_at: string;
        };
        Insert: {
          avatar_url?: string | null;
          created_at?: string;
          full_name?: string | null;
          id: string;
          is_active?: boolean;
          language?: string;
          phone?: string | null;
          theme?: string;
          updated_at?: string;
        };
        Update: {
          avatar_url?: string | null;
          created_at?: string;
          full_name?: string | null;
          id?: string;
          is_active?: boolean;
          language?: string;
          phone?: string | null;
          theme?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      purchase_invoice_items: {
        Row: {
          base_unit_cost: number | null;
          base_quantity: number | null;
          discount: number;
          entered_quantity: number | null;
          entered_unit_cost: number | null;
          id: string;
          invoice_id: string;
          product_id: string;
          quantity: number;
          tax: number;
          total: number;
          unit_cost: number;
          uom_conversion_factor: number | null;
          uom_id: string | null;
          uom_quantity_increment: number | null;
        };
        Insert: {
          base_unit_cost?: number | null;
          base_quantity?: number | null;
          discount?: number;
          entered_quantity?: number | null;
          entered_unit_cost?: number | null;
          id?: string;
          invoice_id: string;
          product_id: string;
          quantity: number;
          tax?: number;
          total: number;
          unit_cost: number;
          uom_conversion_factor?: number | null;
          uom_id?: string | null;
          uom_quantity_increment?: number | null;
        };
        Update: {
          base_unit_cost?: number | null;
          base_quantity?: number | null;
          discount?: number;
          entered_quantity?: number | null;
          entered_unit_cost?: number | null;
          id?: string;
          invoice_id?: string;
          product_id?: string;
          quantity?: number;
          tax?: number;
          total?: number;
          unit_cost?: number;
          uom_conversion_factor?: number | null;
          uom_id?: string | null;
          uom_quantity_increment?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "purchase_invoice_items_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: false;
            referencedRelation: "purchase_invoices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "purchase_invoice_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      purchase_invoices: {
        Row: {
          created_at: string;
          created_by: string | null;
          discount: number;
          id: string;
          invoice_number: string;
          note: string | null;
          paid: number;
          payment_method: Database["public"]["Enums"]["payment_method"] | null;
          status: Database["public"]["Enums"]["invoice_status"];
          subtotal: number;
          supplier_id: string | null;
          tax: number;
          total: number;
          updated_at: string;
          warehouse_id: string | null;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          discount?: number;
          id?: string;
          invoice_number: string;
          note?: string | null;
          paid?: number;
          payment_method?: Database["public"]["Enums"]["payment_method"] | null;
          status?: Database["public"]["Enums"]["invoice_status"];
          subtotal?: number;
          supplier_id?: string | null;
          tax?: number;
          total?: number;
          updated_at?: string;
          warehouse_id?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          discount?: number;
          id?: string;
          invoice_number?: string;
          note?: string | null;
          paid?: number;
          payment_method?: Database["public"]["Enums"]["payment_method"] | null;
          status?: Database["public"]["Enums"]["invoice_status"];
          subtotal?: number;
          supplier_id?: string | null;
          tax?: number;
          total?: number;
          updated_at?: string;
          warehouse_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "purchase_invoices_supplier_id_fkey";
            columns: ["supplier_id"];
            isOneToOne: false;
            referencedRelation: "suppliers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "purchase_invoices_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      purchase_return_items: {
        Row: {
          base_quantity: number | null;
          entered_quantity: number | null;
          entered_unit_cost: number | null;
          id: string;
          invoice_item_id: string | null;
          product_id: string;
          quantity: number;
          return_id: string;
          tax: number;
          total: number;
          unit_cost: number;
          uom_conversion_factor: number | null;
          uom_id: string | null;
          uom_quantity_increment: number | null;
        };
        Insert: {
          base_quantity?: number | null;
          entered_quantity?: number | null;
          entered_unit_cost?: number | null;
          id?: string;
          invoice_item_id?: string | null;
          product_id: string;
          quantity: number;
          return_id: string;
          tax?: number;
          total?: number;
          unit_cost: number;
          uom_conversion_factor?: number | null;
          uom_id?: string | null;
          uom_quantity_increment?: number | null;
        };
        Update: {
          base_quantity?: number | null;
          entered_quantity?: number | null;
          entered_unit_cost?: number | null;
          id?: string;
          invoice_item_id?: string | null;
          product_id?: string;
          quantity?: number;
          return_id?: string;
          tax?: number;
          total?: number;
          unit_cost?: number;
          uom_conversion_factor?: number | null;
          uom_id?: string | null;
          uom_quantity_increment?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "purchase_return_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "purchase_return_items_return_id_fkey";
            columns: ["return_id"];
            isOneToOne: false;
            referencedRelation: "purchase_returns";
            referencedColumns: ["id"];
          },
        ];
      };
      purchase_returns: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          invoice_id: string | null;
          note: string | null;
          refund_method: Database["public"]["Enums"]["payment_method"] | null;
          return_number: string;
          subtotal: number;
          supplier_id: string | null;
          tax: number;
          total: number;
          warehouse_id: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          invoice_id?: string | null;
          note?: string | null;
          refund_method?: Database["public"]["Enums"]["payment_method"] | null;
          return_number: string;
          subtotal?: number;
          supplier_id?: string | null;
          tax?: number;
          total?: number;
          warehouse_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          invoice_id?: string | null;
          note?: string | null;
          refund_method?: Database["public"]["Enums"]["payment_method"] | null;
          return_number?: string;
          subtotal?: number;
          supplier_id?: string | null;
          tax?: number;
          total?: number;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "purchase_returns_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: false;
            referencedRelation: "purchase_invoices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "purchase_returns_supplier_id_fkey";
            columns: ["supplier_id"];
            isOneToOne: false;
            referencedRelation: "suppliers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "purchase_returns_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      sales_invoice_items: {
        Row: {
          base_unit_price: number | null;
          base_quantity: number | null;
          discount: number;
          entered_quantity: number | null;
          entered_unit_price: number | null;
          id: string;
          invoice_id: string;
          product_id: string;
          quantity: number;
          tax: number;
          total: number;
          unit_price: number;
          uom_conversion_factor: number | null;
          uom_id: string | null;
          uom_quantity_increment: number | null;
        };
        Insert: {
          base_unit_price?: number | null;
          base_quantity?: number | null;
          discount?: number;
          entered_quantity?: number | null;
          entered_unit_price?: number | null;
          id?: string;
          invoice_id: string;
          product_id: string;
          quantity: number;
          tax?: number;
          total: number;
          unit_price: number;
          uom_conversion_factor?: number | null;
          uom_id?: string | null;
          uom_quantity_increment?: number | null;
        };
        Update: {
          base_unit_price?: number | null;
          base_quantity?: number | null;
          discount?: number;
          entered_quantity?: number | null;
          entered_unit_price?: number | null;
          id?: string;
          invoice_id?: string;
          product_id?: string;
          quantity?: number;
          tax?: number;
          total?: number;
          unit_price?: number;
          uom_conversion_factor?: number | null;
          uom_id?: string | null;
          uom_quantity_increment?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "sales_invoice_items_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: false;
            referencedRelation: "sales_invoices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sales_invoice_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      sales_invoices: {
        Row: {
          created_at: string;
          created_by: string | null;
          customer_id: string | null;
          discount: number;
          id: string;
          invoice_number: string;
          note: string | null;
          paid: number;
          payment_method: Database["public"]["Enums"]["payment_method"] | null;
          payment_status: Database["public"]["Enums"]["payment_status"];
          status: Database["public"]["Enums"]["invoice_status"];
          subtotal: number;
          tax: number;
          total: number;
          updated_at: string;
          warehouse_id: string | null;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          customer_id?: string | null;
          discount?: number;
          id?: string;
          invoice_number: string;
          note?: string | null;
          paid?: number;
          payment_method?: Database["public"]["Enums"]["payment_method"] | null;
          payment_status?: Database["public"]["Enums"]["payment_status"];
          status?: Database["public"]["Enums"]["invoice_status"];
          subtotal?: number;
          tax?: number;
          total?: number;
          updated_at?: string;
          warehouse_id?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          customer_id?: string | null;
          discount?: number;
          id?: string;
          invoice_number?: string;
          note?: string | null;
          paid?: number;
          payment_method?: Database["public"]["Enums"]["payment_method"] | null;
          payment_status?: Database["public"]["Enums"]["payment_status"];
          status?: Database["public"]["Enums"]["invoice_status"];
          subtotal?: number;
          tax?: number;
          total?: number;
          updated_at?: string;
          warehouse_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "sales_invoices_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sales_invoices_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      sales_return_items: {
        Row: {
          base_quantity: number | null;
          entered_quantity: number | null;
          entered_unit_price: number | null;
          id: string;
          invoice_item_id: string | null;
          product_id: string;
          quantity: number;
          return_id: string;
          tax: number;
          total: number;
          unit_price: number;
          uom_conversion_factor: number | null;
          uom_id: string | null;
          uom_quantity_increment: number | null;
        };
        Insert: {
          base_quantity?: number | null;
          entered_quantity?: number | null;
          entered_unit_price?: number | null;
          id?: string;
          invoice_item_id?: string | null;
          product_id: string;
          quantity: number;
          return_id: string;
          tax?: number;
          total?: number;
          unit_price: number;
          uom_conversion_factor?: number | null;
          uom_id?: string | null;
          uom_quantity_increment?: number | null;
        };
        Update: {
          base_quantity?: number | null;
          entered_quantity?: number | null;
          entered_unit_price?: number | null;
          id?: string;
          invoice_item_id?: string | null;
          product_id?: string;
          quantity?: number;
          return_id?: string;
          tax?: number;
          total?: number;
          unit_price?: number;
          uom_conversion_factor?: number | null;
          uom_id?: string | null;
          uom_quantity_increment?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "sales_return_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sales_return_items_return_id_fkey";
            columns: ["return_id"];
            isOneToOne: false;
            referencedRelation: "sales_returns";
            referencedColumns: ["id"];
          },
        ];
      };
      sales_returns: {
        Row: {
          created_at: string;
          created_by: string | null;
          customer_id: string | null;
          id: string;
          invoice_id: string | null;
          note: string | null;
          refund_method: Database["public"]["Enums"]["payment_method"] | null;
          return_number: string;
          subtotal: number;
          tax: number;
          total: number;
          warehouse_id: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          customer_id?: string | null;
          id?: string;
          invoice_id?: string | null;
          note?: string | null;
          refund_method?: Database["public"]["Enums"]["payment_method"] | null;
          return_number: string;
          subtotal?: number;
          tax?: number;
          total?: number;
          warehouse_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          customer_id?: string | null;
          id?: string;
          invoice_id?: string | null;
          note?: string | null;
          refund_method?: Database["public"]["Enums"]["payment_method"] | null;
          return_number?: string;
          subtotal?: number;
          tax?: number;
          total?: number;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "sales_returns_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sales_returns_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: false;
            referencedRelation: "sales_invoices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sales_returns_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      saved_reports: {
        Row: {
          config: Json;
          config_version: number;
          created_at: string;
          domain: string;
          id: string;
          is_default: boolean;
          is_pinned: boolean;
          last_opened_at: string | null;
          name: string;
          owner_id: string;
          report_id: string;
          updated_at: string;
          visibility: string;
        };
        Insert: {
          config: Json;
          config_version?: number;
          created_at?: string;
          domain: string;
          id?: string;
          is_default?: boolean;
          is_pinned?: boolean;
          last_opened_at?: string | null;
          name: string;
          owner_id: string;
          report_id: string;
          updated_at?: string;
          visibility?: string;
        };
        Update: {
          config?: Json;
          config_version?: number;
          created_at?: string;
          domain?: string;
          id?: string;
          is_default?: boolean;
          is_pinned?: boolean;
          last_opened_at?: string | null;
          name?: string;
          owner_id?: string;
          report_id?: string;
          updated_at?: string;
          visibility?: string;
        };
        Relationships: [];
      };
      stock_movements: {
        Row: {
          adjustment_reason: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          movement_kind: Database["public"]["Enums"]["stock_movement_kind"] | null;
          movement_type: Database["public"]["Enums"]["movement_type"];
          note: string | null;
          product_id: string;
          quantity: number;
          reference: string | null;
          reference_id: string | null;
          reference_type: string | null;
          source_id: string | null;
          source_type: string | null;
          total_cost: number | null;
          unit_cost: number | null;
          entered_quantity: number | null;
          uom_conversion_factor: number | null;
          uom_id: string | null;
          warehouse_id: string;
        };
        Insert: {
          adjustment_reason?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          movement_kind?: Database["public"]["Enums"]["stock_movement_kind"] | null;
          movement_type: Database["public"]["Enums"]["movement_type"];
          note?: string | null;
          product_id: string;
          quantity: number;
          reference?: string | null;
          reference_id?: string | null;
          reference_type?: string | null;
          source_id?: string | null;
          source_type?: string | null;
          total_cost?: number | null;
          unit_cost?: number | null;
          entered_quantity?: number | null;
          uom_conversion_factor?: number | null;
          uom_id?: string | null;
          warehouse_id: string;
        };
        Update: {
          adjustment_reason?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          movement_kind?: Database["public"]["Enums"]["stock_movement_kind"] | null;
          movement_type?: Database["public"]["Enums"]["movement_type"];
          note?: string | null;
          product_id?: string;
          quantity?: number;
          reference?: string | null;
          reference_id?: string | null;
          reference_type?: string | null;
          source_id?: string | null;
          source_type?: string | null;
          total_cost?: number | null;
          unit_cost?: number | null;
          entered_quantity?: number | null;
          uom_conversion_factor?: number | null;
          uom_id?: string | null;
          warehouse_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stock_movements_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_movements_uom_id_fkey";
            columns: ["uom_id"];
            isOneToOne: false;
            referencedRelation: "units";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_movements_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      stock_transfer_items: {
        Row: {
          id: string;
          product_id: string;
          quantity: number;
          transfer_id: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          quantity: number;
          transfer_id: string;
        };
        Update: {
          id?: string;
          product_id?: string;
          quantity?: number;
          transfer_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stock_transfer_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_transfer_items_transfer_id_fkey";
            columns: ["transfer_id"];
            isOneToOne: false;
            referencedRelation: "stock_transfers";
            referencedColumns: ["id"];
          },
        ];
      };
      stock_transfers: {
        Row: {
          created_at: string;
          created_by: string | null;
          from_warehouse_id: string;
          id: string;
          note: string | null;
          status: string;
          to_warehouse_id: string;
          transfer_number: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          from_warehouse_id: string;
          id?: string;
          note?: string | null;
          status?: string;
          to_warehouse_id: string;
          transfer_number: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          from_warehouse_id?: string;
          id?: string;
          note?: string | null;
          status?: string;
          to_warehouse_id?: string;
          transfer_number?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stock_transfers_from_warehouse_id_fkey";
            columns: ["from_warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_transfers_to_warehouse_id_fkey";
            columns: ["to_warehouse_id"];
            isOneToOne: false;
            referencedRelation: "warehouses";
            referencedColumns: ["id"];
          },
        ];
      };
      suppliers: {
        Row: {
          address: string | null;
          balance: number;
          created_at: string;
          email: string | null;
          id: string;
          is_active: boolean;
          is_system: boolean;
          name: string;
          phone: string | null;
          system_key: string | null;
          updated_at: string;
        };
        Insert: {
          address?: string | null;
          balance?: number;
          created_at?: string;
          email?: string | null;
          id?: string;
          is_active?: boolean;
          is_system?: boolean;
          name: string;
          phone?: string | null;
          system_key?: string | null;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          balance?: number;
          created_at?: string;
          email?: string | null;
          id?: string;
          is_active?: boolean;
          is_system?: boolean;
          name?: string;
          phone?: string | null;
          system_key?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      units: {
        Row: {
          created_at: string;
          dimension_code: string;
          factor_to_reference: number | null;
          id: string;
          is_active: boolean;
          is_base_eligible: boolean;
          is_system: boolean;
          name: string;
          name_ar: string | null;
          short_name: string;
          sort_order: number;
        };
        Insert: {
          created_at?: string;
          dimension_code?: string;
          factor_to_reference?: number | null;
          id?: string;
          is_active?: boolean;
          is_base_eligible?: boolean;
          is_system?: boolean;
          name: string;
          name_ar?: string | null;
          short_name: string;
          sort_order?: number;
        };
        Update: {
          created_at?: string;
          dimension_code?: string;
          factor_to_reference?: number | null;
          id?: string;
          is_active?: boolean;
          is_base_eligible?: boolean;
          is_system?: boolean;
          name?: string;
          name_ar?: string | null;
          short_name?: string;
          sort_order?: number;
        };
        Relationships: [];
      };
      user_roles: {
        Row: {
          created_at: string;
          id: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          role?: Database["public"]["Enums"]["app_role"];
          user_id?: string;
        };
        Relationships: [];
      };
      warehouses: {
        Row: {
          address: string | null;
          code: string | null;
          created_at: string;
          id: string;
          is_active: boolean;
          is_default: boolean;
          name: string;
          name_ar: string | null;
          updated_at: string;
        };
        Insert: {
          address?: string | null;
          code?: string | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          is_default?: boolean;
          name: string;
          name_ar?: string | null;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          code?: string | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          is_default?: boolean;
          name?: string;
          name_ar?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      document_numbering: {
        Row: {
          current_value: number;
          date_part: string;
          document_type: string;
          format_tokens: string;
          id: string;
          is_active: boolean;
          label_ar: string;
          label_en: string;
          padding: number;
          prefix: string;
          reset_policy: string;
          scope: string;
          scope_id: string | null;
          section: string;
          separator: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          current_value?: number;
          date_part?: string;
          document_type: string;
          format_tokens?: string;
          id?: string;
          is_active?: boolean;
          label_ar?: string;
          label_en?: string;
          padding?: number;
          prefix?: string;
          reset_policy?: string;
          scope?: string;
          scope_id?: string | null;
          section?: string;
          separator?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          current_value?: number;
          date_part?: string;
          document_type?: string;
          format_tokens?: string;
          id?: string;
          is_active?: boolean;
          label_ar?: string;
          label_en?: string;
          padding?: number;
          prefix?: string;
          reset_policy?: string;
          scope?: string;
          scope_id?: string | null;
          section?: string;
          separator?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      customer_ledger_report_rows: {
        Row: {
          created_by: string | null;
          credit: number | null;
          credit_limit: number | null;
          currency_code: string | null;
          customer_id: string | null;
          customer_is_active: boolean | null;
          customer_is_system: boolean | null;
          customer_name: string | null;
          customer_phone: string | null;
          debit: number | null;
          entry_type: string | null;
          exchange_rate: number | null;
          ledger_entry_id: string | null;
          note: string | null;
          occurred_at: string | null;
          original_amount: number | null;
          reference_id: string | null;
          reference_type: string | null;
        };
        Relationships: [];
      };
      customer_receipt_register: {
        Row: {
          amount: number | null;
          bank_account_id: string | null;
          bank_account_name_ar: string | null;
          cashbox_id: string | null;
          cashbox_name_ar: string | null;
          created_at: string | null;
          created_by: string | null;
          created_by_name: string | null;
          currency_code: string | null;
          customer_id: string | null;
          customer_name: string | null;
          exchange_rate: number | null;
          invoice_id: string | null;
          invoice_number: string | null;
          journal_entry_id: string | null;
          note: string | null;
          original_amount: number | null;
          payment_date: string | null;
          payment_group_id: string | null;
          payment_id: string | null;
          payment_method: Database["public"]["Enums"]["payment_method"] | null;
          payment_method_id: string | null;
          payment_reference: string | null;
          receipt_number: string | null;
          transaction_type: string | null;
        };
        Relationships: [];
      };
      purchase_invoice_register: {
        Row: {
          additional_costs_total: number | null;
          advance_applied: number | null;
          bank_account_id: string | null;
          base_currency_code: string | null;
          cashbox_id: string | null;
          company_id: string | null;
          created_at: string | null;
          created_by: string | null;
          created_by_name: string | null;
          currency_code: string | null;
          discount: number | null;
          document_number: string | null;
          exchange_rate: number | null;
          invoice_id: string | null;
          invoice_number: string | null;
          journal_entry_id: string | null;
          journal_entry_number: string | null;
          journal_total_credit: number | null;
          journal_total_debit: number | null;
          landed_cost_status: string | null;
          paid: number | null;
          payment_method: Database["public"]["Enums"]["payment_method"] | null;
          payment_method_id: string | null;
          payment_reference: string | null;
          payment_status: Database["public"]["Enums"]["payment_status"] | null;
          revision_count: number | null;
          status: Database["public"]["Enums"]["invoice_status"] | null;
          subtotal: number | null;
          supplier_id: string | null;
          supplier_name: string | null;
          supplier_phone: string | null;
          tax: number | null;
          tax_recoverable: boolean | null;
          total: number | null;
          walk_in_name: string | null;
          warehouse_id: string | null;
          warehouse_name: string | null;
          warehouse_name_ar: string | null;
        };
        Relationships: [];
      };
      purchase_register: {
        Row: {
          allocated_additional_cost: number | null;
          base_uom_id: string | null;
          base_uom_name: string | null;
          base_uom_name_ar: string | null;
          created_at: string | null;
          created_by: string | null;
          currency_code: string | null;
          discount: number | null;
          effective_unit_cost: number | null;
          entered_quantity: number | null;
          entered_unit_cost: number | null;
          exchange_rate: number | null;
          increases_inventory: boolean | null;
          invoice_id: string | null;
          invoice_number: string | null;
          item_name: string | null;
          item_name_ar: string | null;
          line_type: string | null;
          net_amount: number | null;
          original_total: number | null;
          original_unit_cost: number | null;
          payment_method: Database["public"]["Enums"]["payment_method"] | null;
          payment_status: Database["public"]["Enums"]["payment_status"] | null;
          product_id: string | null;
          purchase_item_id: string | null;
          quantity: number | null;
          sku: string | null;
          status: Database["public"]["Enums"]["invoice_status"] | null;
          stock_effect: string | null;
          supplier_id: string | null;
          supplier_name: string | null;
          tax: number | null;
          total: number | null;
          unit_cost: number | null;
          uom_conversion_factor: number | null;
          uom_id: string | null;
          uom_name: string | null;
          uom_name_ar: string | null;
          warehouse_id: string | null;
        };
        Relationships: [];
      };
      purchase_return_register: {
        Row: {
          bank_account_id: string | null;
          base_quantity: number | null;
          cash_refund_amount: number | null;
          cashbox_id: string | null;
          company_id: string | null;
          created_at: string | null;
          created_by: string | null;
          created_by_name: string | null;
          currency_code: string | null;
          document_number: string | null;
          entered_quantity: number | null;
          entered_unit_cost: number | null;
          exchange_rate: number | null;
          invoice_id: string | null;
          invoice_item_id: string | null;
          invoice_number: string | null;
          item_name: string | null;
          item_name_ar: string | null;
          landed_cost_amount: number | null;
          landed_cost_treatment: string | null;
          line_type: string | null;
          original_total: number | null;
          original_unit_cost: number | null;
          party_settled_amount: number | null;
          payment_method_id: string | null;
          product_id: string | null;
          quantity: number | null;
          refund_method: Database["public"]["Enums"]["payment_method"] | null;
          return_id: string | null;
          return_item_id: string | null;
          return_number: string | null;
          return_subtotal: number | null;
          return_tax: number | null;
          return_total: number | null;
          sku: string | null;
          supplier_id: string | null;
          supplier_name: string | null;
          tax: number | null;
          total: number | null;
          unit_cost: number | null;
          uom_conversion_factor: number | null;
          uom_id: string | null;
          warehouse_id: string | null;
          warehouse_name: string | null;
        };
        Relationships: [];
      };
      sales_invoice_register: {
        Row: {
          advance_applied: number | null;
          bank_account_id: string | null;
          base_currency_code: string | null;
          cashbox_id: string | null;
          company_id: string | null;
          created_at: string | null;
          created_by: string | null;
          created_by_name: string | null;
          currency_code: string | null;
          customer_id: string | null;
          customer_name: string | null;
          customer_phone: string | null;
          discount: number | null;
          document_number: string | null;
          exchange_rate: number | null;
          in_kind_applied: number | null;
          invoice_id: string | null;
          invoice_number: string | null;
          paid: number | null;
          payment_method: Database["public"]["Enums"]["payment_method"] | null;
          payment_method_id: string | null;
          payment_reference: string | null;
          payment_status: Database["public"]["Enums"]["payment_status"] | null;
          revision_count: number | null;
          status: Database["public"]["Enums"]["invoice_status"] | null;
          subtotal: number | null;
          tax: number | null;
          total: number | null;
          walk_in_name: string | null;
          warehouse_id: string | null;
          warehouse_name: string | null;
          warehouse_name_ar: string | null;
        };
        Relationships: [];
      };
      sales_register: {
        Row: {
          base_uom_id: string | null;
          base_uom_name: string | null;
          base_uom_name_ar: string | null;
          created_at: string | null;
          created_by: string | null;
          currency_code: string | null;
          customer_id: string | null;
          customer_name: string | null;
          description: string | null;
          discount: number | null;
          entered_quantity: number | null;
          entered_unit_price: number | null;
          exchange_rate: number | null;
          invoice_id: string | null;
          invoice_item_id: string | null;
          invoice_number: string | null;
          item_name: string | null;
          item_name_ar: string | null;
          line_cost: number | null;
          line_type: string | null;
          net_amount: number | null;
          original_total: number | null;
          original_unit_price: number | null;
          payment_method: Database["public"]["Enums"]["payment_method"] | null;
          payment_status: Database["public"]["Enums"]["payment_status"] | null;
          product_id: string | null;
          quantity: number | null;
          sku: string | null;
          status: Database["public"]["Enums"]["invoice_status"] | null;
          stock_effect: string | null;
          tax: number | null;
          total: number | null;
          unit_price: number | null;
          uom_conversion_factor: number | null;
          uom_id: string | null;
          uom_name: string | null;
          uom_name_ar: string | null;
          warehouse_id: string | null;
        };
        Relationships: [];
      };
      sales_return_register: {
        Row: {
          bank_account_id: string | null;
          base_quantity: number | null;
          cash_refund_amount: number | null;
          cashbox_id: string | null;
          company_id: string | null;
          created_at: string | null;
          created_by: string | null;
          created_by_name: string | null;
          currency_code: string | null;
          customer_id: string | null;
          customer_name: string | null;
          document_number: string | null;
          entered_quantity: number | null;
          entered_unit_price: number | null;
          exchange_rate: number | null;
          invoice_id: string | null;
          invoice_item_id: string | null;
          invoice_number: string | null;
          item_name: string | null;
          item_name_ar: string | null;
          line_type: string | null;
          original_total: number | null;
          original_unit_price: number | null;
          party_settled_amount: number | null;
          payment_method_id: string | null;
          product_id: string | null;
          quantity: number | null;
          refund_method: Database["public"]["Enums"]["payment_method"] | null;
          return_id: string | null;
          return_item_id: string | null;
          return_number: string | null;
          return_subtotal: number | null;
          return_tax: number | null;
          return_total: number | null;
          sku: string | null;
          tax: number | null;
          total: number | null;
          unit_price: number | null;
          uom_conversion_factor: number | null;
          uom_id: string | null;
          warehouse_id: string | null;
          warehouse_name: string | null;
        };
        Relationships: [];
      };
      stock_movement_report_rows: {
        Row: {
          adjustment_reason: string | null;
          base_uom_id: string | null;
          category_id: string | null;
          created_at: string | null;
          created_by: string | null;
          entered_quantity: number | null;
          item_name: string | null;
          item_name_ar: string | null;
          min_stock: number | null;
          movement_id: string | null;
          movement_kind: Database["public"]["Enums"]["stock_movement_kind"] | null;
          movement_type: Database["public"]["Enums"]["movement_type"] | null;
          note: string | null;
          owner_id: string | null;
          owner_type: string | null;
          product_id: string | null;
          production_order_id: string | null;
          quantity: number | null;
          reference: string | null;
          reference_id: string | null;
          reference_type: string | null;
          sku: string | null;
          source_id: string | null;
          source_type: string | null;
          total_cost: number | null;
          unit_cost: number | null;
          uom_conversion_factor: number | null;
          uom_id: string | null;
          warehouse_id: string | null;
          warehouse_name: string | null;
          warehouse_name_ar: string | null;
        };
        Relationships: [];
      };
      supplier_ledger_report_rows: {
        Row: {
          created_by: string | null;
          credit: number | null;
          currency_code: string | null;
          debit: number | null;
          due_date: string | null;
          entry_type: string | null;
          exchange_rate: number | null;
          ledger_entry_id: string | null;
          note: string | null;
          occurred_at: string | null;
          original_amount: number | null;
          reference_id: string | null;
          reference_type: string | null;
          supplier_id: string | null;
          supplier_is_active: boolean | null;
          supplier_is_system: boolean | null;
          supplier_name: string | null;
          supplier_phone: string | null;
        };
        Relationships: [];
      };
      supplier_payment_register: {
        Row: {
          account_code: string | null;
          amount: number | null;
          bank_account_id: string | null;
          bank_account_name_ar: string | null;
          cashbox_id: string | null;
          cashbox_name_ar: string | null;
          created_at: string | null;
          created_by: string | null;
          created_by_name: string | null;
          currency_code: string | null;
          exchange_rate: number | null;
          journal_entry_id: string | null;
          notes: string | null;
          original_amount: number | null;
          payment_date: string | null;
          payment_id: string | null;
          payment_method: string | null;
          supplier_id: string | null;
          supplier_name: string | null;
          voucher_number: string | null;
        };
        Relationships: [];
      };
      unit_usage_summary: {
        Row: {
          product_count: number | null;
          unit_id: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      allocate_sales_invoice_item_batches: {
        Args: {

        };
        Returns: string;
      };
      assert_payment_splits_balance: {
        Args: {

        };
        Returns: string;
      };
      assert_period_open: {
        Args: {
          p_date: string;
        };
        Returns: string;
      };
      assert_split_payment_document_balance: {
        Args: {

        };
        Returns: string;
      };
      assign_account_costing_scope_from_parent: {
        Args: {

        };
        Returns: string;
      };
      audit_item_policy_snapshot: {
        Args: {
          p_item_id: string;
          p_action: string;
          p_before: Json;
          p_after: Json;
          p_source: string;
        };
        Returns: string;
      };
      backup_settings_before_write: {
        Args: {

        };
        Returns: string;
      };
      business_now: {
        Args: {

        };
        Returns: string;
      };
      business_timestamp: {
        Args: {
          p_date: string;
          p_time?: string;
        };
        Returns: string;
      };
      business_timezone: {
        Args: {

        };
        Returns: string;
      };
      business_today: {
        Args: {

        };
        Returns: string;
      };
      can_author_payment_methods: {
        Args: {

        };
        Returns: boolean;
      };
      can_operate_milling: {
        Args: {

        };
        Returns: boolean;
      };
      can_read_expense_entry: {
        Args: {
          p_entry_id: string;
          p_user: string;
        };
        Returns: boolean;
      };
      can_read_finance: {
        Args: {
          p_user: string;
        };
        Returns: boolean;
      };
      can_view_milling: {
        Args: {

        };
        Returns: boolean;
      };
      cancel_backup_job: {
        Args: {
          p_job_id: string;
        };
        Returns: string;
      };
      capture_milling_service_estimate_from_intake: {
        Args: {

        };
        Returns: string;
      };
      company_costing_method: {
        Args: {

        };
        Returns: string;
      };
      consume_purchase_return_item_batches: {
        Args: {

        };
        Returns: string;
      };
      create_opening_balance: {
        Args: {
          _effective_date: string;
          _lines: Json;
          _notes?: string;
        };
        Returns: string;
      };
      customer_balance_lock: {
        Args: {
          p_customer_id: string;
        };
        Returns: number;
      };
      customer_balance_reconciliation_report: {
        Args: {

        };
        Returns: Json[];
      };
      customer_credit_limit_allows: {
        Args: {
          p_customer_id: string;
          p_new_due: number;
        };
        Returns: boolean;
      };
      delete_expense_category: {
        Args: {
          p_id: string;
        };
        Returns: string;
      };
      derive_payment_status: {
        Args: {
          p_paid: number;
          p_total: number;
        };
        Returns: string;
      };
      enforce_invoice_product_flags: {
        Args: {

        };
        Returns: string;
      };
      expense_actor: {
        Args: {

        };
        Returns: string;
      };
      expense_assert_capability: {
        Args: {
          p_user: string;
          p_capability: string;
        };
        Returns: string;
      };
      expense_can: {
        Args: {
          p_user: string;
          p_capability: string;
        };
        Returns: boolean;
      };
      expense_category_management: {
        Args: {

        };
        Returns: Json[];
      };
      expense_category_postable_accounts: {
        Args: {

        };
        Returns: Json[];
      };
      expense_detail: {
        Args: {
          p_entry_id: string;
        };
        Returns: Json;
      };
      expense_line_net: {
        Args: {
          p_gross: number;
          p_tax_rate: number;
          p_mode: string;
        };
        Returns: number;
      };
      expense_line_production_base_amount: {
        Args: {
          p_net_amount: number;
          p_tax_amount: number;
          p_tax_recoverable: boolean;
        };
        Returns: number;
      };
      expense_log_action: {
        Args: {
          p_entry_id: string;
          p_action: string;
          p_from: string;
          p_to: string;
          p_reason?: string;
          p_actor?: string;
        };
        Returns: string;
      };
      expense_lookups: {
        Args: {
          p_include_archived?: boolean;
        };
        Returns: Json;
      };
      expense_posting_account_code: {
        Args: {
          p_role: string;
        };
        Returns: string;
      };
      expense_required_approval_rank: {
        Args: {
          p_amount: number;
        };
        Returns: number;
      };
      expense_reverse_supplier_ledger: {
        Args: {
          p_supplier_id: string;
          p_source_key: string;
          p_reference_type: string;
          p_reference_id: string;
          p_reversal_key: string;
          p_note?: string;
          p_actor?: string;
        };
        Returns: string;
      };
      expense_role_rank: {
        Args: {
          p_user: string;
        };
        Returns: number;
      };
      expense_round: {
        Args: {
          p_value: number;
        };
        Returns: number;
      };
      expense_settlement_status: {
        Args: {
          p_current: string;
          p_paid: number;
          p_total: number;
        };
        Returns: string;
      };
      expense_summary: {
        Args: {
          p_date_from?: string;
          p_date_to?: string;
          p_warehouse_id?: string;
        };
        Returns: Json;
      };
      expense_write_supplier_ledger: {
        Args: {
          p_supplier_id: string;
          p_entry_type: string;
          p_side: string;
          p_amount: number;
          p_reference_type: string;
          p_reference_id: string;
          p_source_key: string;
          p_due_date?: string;
          p_occurred_at?: string;
          p_note?: string;
          p_actor?: string;
        };
        Returns: string;
      };
      fn_document_numbering_sequence_name: {
        Args: {
          p_document_type: string;
        };
        Returns: string;
      };
      fn_format_document_number: {
        Args: {
          p_sequence: number;
          p_prefix: string;
          p_format: string;
          p_padding: number;
          p_separator: string;
          p_date_part: string;
          p_at?: string;
        };
        Returns: string;
      };
      fn_next_document_number: {
        Args: {
          p_document_type: string;
          p_company_id?: string;
          p_branch_id?: string;
          p_pos_id?: string;
          p_at?: string;
        };
        Returns: string;
      };
      fn_resolve_document_numbering: {
        Args: {
          p_document_type: string;
          p_company_id?: string;
          p_branch_id?: string;
          p_pos_id?: string;
        };
        Returns: string;
      };
      get_chart_of_accounts_tree: {
        Args: {

        };
        Returns: Json[];
      };
      get_company_cost_layer_totals: {
        Args: {
          p_warehouse_id?: string;
        };
        Returns: Json[];
      };
      get_dashboard_inventory_summary: {
        Args: {

        };
        Returns: Json;
      };
      gin_extract_query_trgm: {
        Args: {
          arg1: string;
          arg2: string;
          arg3: number;
          arg4: string;
          arg5: string;
          arg6: string;
          arg7: string;
        };
        Returns: string;
      };
      gin_extract_value_trgm: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: string;
      };
      gin_trgm_consistent: {
        Args: {
          arg1: string;
          arg2: number;
          arg3: string;
          arg4: number;
          arg5: string;
          arg6: string;
          arg7: string;
          arg8: string;
        };
        Returns: boolean;
      };
      gin_trgm_triconsistent: {
        Args: {
          arg1: string;
          arg2: number;
          arg3: string;
          arg4: number;
          arg5: string;
          arg6: string;
          arg7: string;
        };
        Returns: string;
      };
      grain_types_output_map_ratio_is_valid: {
        Args: {
          p_output_map: Json;
        };
        Returns: boolean;
      };
      gtrgm_compress: {
        Args: {
          arg1: string;
        };
        Returns: string;
      };
      gtrgm_consistent: {
        Args: {
          arg1: string;
          arg2: string;
          arg3: number;
          arg4: string;
          arg5: string;
        };
        Returns: boolean;
      };
      gtrgm_decompress: {
        Args: {
          arg1: string;
        };
        Returns: string;
      };
      gtrgm_distance: {
        Args: {
          arg1: string;
          arg2: string;
          arg3: number;
          arg4: string;
          arg5: string;
        };
        Returns: number;
      };
      gtrgm_in: {
        Args: {
          arg1: string;
        };
        Returns: string;
      };
      gtrgm_options: {
        Args: {
          arg1: string;
        };
        Returns: string;
      };
      gtrgm_out: {
        Args: {
          arg1: string;
        };
        Returns: string;
      };
      gtrgm_penalty: {
        Args: {
          arg1: string;
          arg2: string;
          arg3: string;
        };
        Returns: string;
      };
      gtrgm_picksplit: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: string;
      };
      gtrgm_same: {
        Args: {
          arg1: string;
          arg2: string;
          arg3: string;
        };
        Returns: string;
      };
      gtrgm_union: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: string;
      };
      guard_allocated_expense_reversal: {
        Args: {

        };
        Returns: string;
      };
      guard_company_production_material_scope: {
        Args: {

        };
        Returns: string;
      };
      guard_company_stock_movement_scope: {
        Args: {

        };
        Returns: string;
      };
      guard_expense_category_workflow_account: {
        Args: {

        };
        Returns: string;
      };
      guard_expense_draft_post_reason: {
        Args: {

        };
        Returns: string;
      };
      guard_four_payment_method_catalogue: {
        Args: {

        };
        Returns: string;
      };
      guard_four_payment_method_write: {
        Args: {

        };
        Returns: string;
      };
      guard_production_company_stock_scope: {
        Args: {

        };
        Returns: string;
      };
      guard_purchase_invoice_walk_in_name: {
        Args: {

        };
        Returns: string;
      };
      guard_purchase_return_item_origin: {
        Args: {

        };
        Returns: string;
      };
      guard_reverse_production_with_shared_expenses: {
        Args: {
          p_order_id: string;
        };
        Returns: string;
      };
      guard_sales_invoice_walk_in_name: {
        Args: {

        };
        Returns: string;
      };
      guard_split_tender_approved: {
        Args: {

        };
        Returns: string;
      };
      guard_supplier_payment_cash_supplier: {
        Args: {

        };
        Returns: string;
      };
      handle_new_user: {
        Args: {

        };
        Returns: string;
      };
      has_role: {
        Args: {
          _user_id: string;
          _role: string;
        };
        Returns: boolean;
      };
      is_cash_supplier: {
        Args: {
          p_supplier_id: string;
        };
        Returns: boolean;
      };
      is_platform_admin: {
        Args: {
          p_user_id: string;
        };
        Returns: boolean;
      };
      is_platform_superadmin: {
        Args: {
          p_user_id: string;
        };
        Returns: boolean;
      };
      is_staff: {
        Args: {
          _user_id: string;
        };
        Returns: boolean;
      };
      is_system_customer: {
        Args: {
          p_customer_id: string;
        };
        Returns: boolean;
      };
      item_effective_policy: {
        Args: {
          p_item_id: string;
        };
        Returns: string;
      };
      item_has_stock_history: {
        Args: {
          p_item_id: string;
        };
        Returns: boolean;
      };
      item_line_type: {
        Args: {
          p_item_id: string;
          p_is_ad_hoc?: boolean;
        };
        Returns: string;
      };
      item_stock_effect: {
        Args: {
          p_item_id: string;
          p_direction: string;
        };
        Returns: string;
      };
      ledger_account_code_for_payment_method: {
        Args: {
          p_payment_method: string;
        };
        Returns: string;
      };
      list_expenses: {
        Args: {
          p_search?: string;
          p_status?: string[];
          p_category_id?: string;
          p_warehouse_id?: string;
          p_cost_center_id?: string;
          p_project_id?: string;
          p_supplier_id?: string;
          p_employee_id?: string;
          p_payment_state?: string;
          p_date_from?: string;
          p_date_to?: string;
          p_amount_min?: number;
          p_amount_max?: number;
          p_category_ids?: string[];
          p_limit?: number;
          p_cursor_date?: string;
          p_cursor_id?: string;
        };
        Returns: Json[];
      };
      next_expense_reference: {
        Args: {

        };
        Returns: string;
      };
      next_invoice_number: {
        Args: {

        };
        Returns: string;
      };
      next_journal_number: {
        Args: {
          p_date: string;
        };
        Returns: string;
      };
      next_purchase_number: {
        Args: {

        };
        Returns: string;
      };
      next_purchase_return_number: {
        Args: {

        };
        Returns: string;
      };
      next_sales_return_number: {
        Args: {

        };
        Returns: string;
      };
      next_stock_adjustment_number: {
        Args: {

        };
        Returns: string;
      };
      next_stock_opening_number: {
        Args: {

        };
        Returns: string;
      };
      next_supplier_voucher_number: {
        Args: {

        };
        Returns: string;
      };
      next_transfer_number: {
        Args: {

        };
        Returns: string;
      };
      normalize_auth_user_token_columns: {
        Args: {

        };
        Returns: string;
      };
      payment_method_catalog_id: {
        Args: {
          p_stored: string;
        };
        Returns: string;
      };
      payment_method_catalog_view: {
        Args: {

        };
        Returns: Json[];
      };
      payment_method_clean_label: {
        Args: {
          p_label: string;
        };
        Returns: string;
      };
      payment_method_is_allowed: {
        Args: {
          p_value: string;
          p_context: string;
        };
        Returns: boolean;
      };
      payment_method_ledger_account: {
        Args: {
          p_stored: string;
        };
        Returns: string;
      };
      payment_method_legacy_id: {
        Args: {
          p_id: string;
        };
        Returns: string;
      };
      payment_method_resolve_id: {
        Args: {
          p_value: string;
        };
        Returns: string;
      };
      payment_method_settings_guard: {
        Args: {

        };
        Returns: string;
      };
      payment_methods_authoring_guard: {
        Args: {

        };
        Returns: string;
      };
      payment_methods_delete_guard: {
        Args: {

        };
        Returns: string;
      };
      platform_admin_audit: {
        Args: {

        };
        Returns: Json[];
      };
      platform_admin_audit_self: {
        Args: {

        };
        Returns: Json[];
      };
      policy_runtime_functions: {
        Args: {

        };
        Returns: string[];
      };
      post_opening_balance: {
        Args: {
          _document_id: string;
        };
        Returns: string;
      };
      prevent_last_active_store_owner_removal: {
        Args: {

        };
        Returns: string;
      };
      product_quantity_in_base: {
        Args: {
          _product_id: string;
          _quantity: number;
          _unit_id: string;
          _direction: string;
        };
        Returns: number;
      };
      product_uom_factor: {
        Args: {
          _product_id: string;
          _unit_id: string;
          _direction: string;
        };
        Returns: number;
      };
      product_uom_price: {
        Args: {
          _product_id: string;
          _unit_id: string;
          _direction: string;
          _company_id?: number;
        };
        Returns: number;
      };
      production_cost_sources: {
        Args: {

        };
        Returns: Json[];
      };
      production_expense_line_available: {
        Args: {
          p_expense_line_id: string;
        };
        Returns: Json[];
      };
      production_guard_cost_allocation_write: {
        Args: {

        };
        Returns: string;
      };
      production_guard_posted_void_output: {
        Args: {

        };
        Returns: string;
      };
      production_inventory_account_code: {
        Args: {
          p_class: string;
        };
        Returns: string;
      };
      production_link_movement_to_order: {
        Args: {

        };
        Returns: string;
      };
      production_mass_in_kg: {
        Args: {
          p_product_id: string;
          p_base_quantity: number;
        };
        Returns: number;
      };
      production_order_cost_detail: {
        Args: {
          p_order_id: string;
        };
        Returns: Json;
      };
      production_order_history: {
        Args: {
          p_limit?: number;
        };
        Returns: Json[];
      };
      production_output_has_downstream_use: {
        Args: {
          p_output_id: string;
        };
        Returns: boolean;
      };
      production_product_is_company_stock: {
        Args: {
          p_product_id: string;
        };
        Returns: boolean;
      };
      production_quantity_in_base: {
        Args: {
          p_product_id: string;
          p_quantity: number;
          p_uom_id: string;
        };
        Returns: number;
      };
      purchase_invoice_returnable_quantities: {
        Args: {
          p_invoice_id: string;
        };
        Returns: Json[];
      };
      recalculate_customer_balance: {
        Args: {
          p_customer_id: string;
        };
        Returns: Json;
      };
      recalculate_supplier_balance: {
        Args: {
          p_supplier_id: string;
          p_reason?: string;
        };
        Returns: number;
      };
      reject_cash_supplier_opening_balance: {
        Args: {

        };
        Returns: string;
      };
      reject_custody_items_in_commercial_documents: {
        Args: {

        };
        Returns: string;
      };
      reject_paid_credit_sale_creation: {
        Args: {

        };
        Returns: string;
      };
      request_backup_job: {
        Args: {
          p_kind: string;
          p_target_file?: string;
          p_note?: string;
        };
        Returns: string;
      };
      require_purchase_batch_for_batch_items: {
        Args: {

        };
        Returns: string;
      };
      required_payment_ledger_accounts: {
        Args: {

        };
        Returns: Json[];
      };
      resolve_default_settlement_vessel: {
        Args: {
          p_method: string;
        };
        Returns: Json[];
      };
      resolve_document_settlement_account: {
        Args: {
          p_payment_method: string;
          p_cashbox_id?: string;
          p_bank_account_id?: string;
          p_payment_method_id?: string;
        };
        Returns: string;
      };
      resolve_purchase_line: {
        Args: {
          p_line: Json;
          o_product_id: string;
          o_quantity: string;
          o_line_type: string;
          o_stock_effect: string;
        };
        Returns: string;
      };
      resolve_sale_line: {
        Args: {
          p_line: Json;
          o_product_id: string;
          o_quantity: string;
          o_line_type: string;
          o_stock_effect: string;
          o_service_name: string;
        };
        Returns: string;
      };
      resolve_unit_cost: {
        Args: {
          p_product_id: string;
          p_warehouse_id?: string;
          p_as_of?: string;
        };
        Returns: number;
      };
      resolve_writable_payment_method: {
        Args: {
          p_value: string;
          p_context: string;
          p_strict_context?: boolean;
        };
        Returns: string;
      };
      restore_sales_return_item_batches: {
        Args: {

        };
        Returns: string;
      };
      reverse_opening_balance: {
        Args: {
          _document_id: string;
          _reason: string;
        };
        Returns: string;
      };
      rpc_allowlist: {
        Args: {

        };
        Returns: string[];
      };
      sales_line_cost: {
        Args: {
          p_item_id: string;
          p_invoice_id: string;
          p_quantity: number;
          p_line_type?: string;
        };
        Returns: number;
      };
      save_expense_category: {
        Args: {
          p_id?: string;
          p_name?: string;
          p_name_ar?: string;
          p_sort_order?: number;
          p_notes?: string;
          p_is_active?: boolean;
          p_account_id?: string;
        };
        Returns: string;
      };
      set_limit: {
        Args: {
          arg1: number;
        };
        Returns: number;
      };
      set_period_status: {
        Args: {
          p_period_id: string;
          p_status: string;
        };
        Returns: boolean;
      };
      show_limit: {
        Args: {

        };
        Returns: number;
      };
      show_trgm: {
        Args: {
          arg1: string;
        };
        Returns: string[];
      };
      similarity: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: number;
      };
      similarity_dist: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: number;
      };
      similarity_op: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: boolean;
      };
      strict_word_similarity: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: number;
      };
      strict_word_similarity_commutator_op: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: boolean;
      };
      strict_word_similarity_dist_commutator_op: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: number;
      };
      strict_word_similarity_dist_op: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: number;
      };
      strict_word_similarity_op: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: boolean;
      };
      sync_item_class_from_policy: {
        Args: {

        };
        Returns: string;
      };
      sync_product_base_uom: {
        Args: {

        };
        Returns: string;
      };
      sync_product_cost_price_from_layer: {
        Args: {

        };
        Returns: string;
      };
      sync_purchase_invoice_item_batch: {
        Args: {

        };
        Returns: string;
      };
      tg_customer_ledger_sync_balance: {
        Args: {

        };
        Returns: string;
      };
      tg_customer_ledger_system_guard: {
        Args: {

        };
        Returns: string;
      };
      tg_customers_system_guard: {
        Args: {

        };
        Returns: string;
      };
      tg_expense_capture_approval_rank: {
        Args: {

        };
        Returns: string;
      };
      tg_expense_entries_guard: {
        Args: {

        };
        Returns: string;
      };
      tg_expense_lines_sync_total: {
        Args: {

        };
        Returns: string;
      };
      tg_expense_payments_sync_entry: {
        Args: {

        };
        Returns: string;
      };
      tg_guard_item_policy_change: {
        Args: {

        };
        Returns: string;
      };
      tg_journal_entries_no_delete: {
        Args: {

        };
        Returns: string;
      };
      tg_landed_cost_items_currency_guard: {
        Args: {

        };
        Returns: string;
      };
      tg_platform_admins_keep_superadmin: {
        Args: {

        };
        Returns: string;
      };
      tg_prevent_custody_doc_number_change: {
        Args: {

        };
        Returns: string;
      };
      tg_prevent_invoice_number_change: {
        Args: {

        };
        Returns: string;
      };
      tg_prevent_milling_doc_number_change: {
        Args: {

        };
        Returns: string;
      };
      tg_prevent_production_order_number_change: {
        Args: {

        };
        Returns: string;
      };
      tg_prevent_voucher_number_change: {
        Args: {

        };
        Returns: string;
      };
      tg_set_updated_at: {
        Args: {

        };
        Returns: string;
      };
      tg_stock_movements_engine_only: {
        Args: {

        };
        Returns: string;
      };
      tg_supplier_ledger_sync_balance: {
        Args: {

        };
        Returns: string;
      };
      tg_suppliers_system_guard: {
        Args: {

        };
        Returns: string;
      };
      touch_grain_type_updated_at: {
        Args: {

        };
        Returns: string;
      };
      trg_purchase_invoice_to_supplier_ledger: {
        Args: {

        };
        Returns: string;
      };
      trg_purchase_return_to_supplier_ledger: {
        Args: {

        };
        Returns: string;
      };
      unit_is_referenced: {
        Args: {
          p_unit_id: string;
        };
        Returns: boolean;
      };
      unit_product_usage_count: {
        Args: {
          p_unit_id: string;
        };
        Returns: number;
      };
      update_opening_balance: {
        Args: {
          _document_id: string;
          _effective_date: string;
          _lines: Json;
          _notes?: string;
        };
        Returns: string;
      };
      validate_expense_category_account: {
        Args: {

        };
        Returns: string;
      };
      word_similarity: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: number;
      };
      word_similarity_commutator_op: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: boolean;
      };
      word_similarity_dist_commutator_op: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: number;
      };
      word_similarity_dist_op: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: number;
      };
      word_similarity_op: {
        Args: {
          arg1: string;
          arg2: string;
        };
        Returns: boolean;
      };
    };
    Enums: {
      app_role: "owner" | "manager" | "accountant" | "cashier" | "warehouse";
      invoice_status:
        | "draft"
        | "confirmed"
        | "paid"
        | "unpaid"
        | "partial"
        | "cancelled"
        | "returned"
        | "received"
        | "completed";
      movement_type:
        | "purchase"
        | "sale"
        | "adjustment"
        | "transfer_in"
        | "transfer_out"
        | "return_in"
        | "return_out"
        | "opening"
        | "purchase_return"
        | "sale_return"
        | "production_in"
        | "production_out";
      stock_movement_kind:
        | "issue"
        | "receive"
        | "adjust"
        | "transfer"
        | "convert"
        | "production_consume"
        | "production_output";
      payment_method:
        "cash" | "card" | "bank_transfer" | "credit" | "mobile_money" | "split" | "cheque";
      payment_status: "unpaid" | "partial" | "paid" | "overpaid";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

const Constants = {
  public: {
    Enums: {
      app_role: ["owner", "manager", "accountant", "cashier", "warehouse"],
      invoice_status: [
        "draft",
        "confirmed",
        "paid",
        "unpaid",
        "partial",
        "cancelled",
        "returned",
        "received",
        "completed",
      ],
      movement_type: [
        "purchase",
        "sale",
        "adjustment",
        "transfer_in",
        "transfer_out",
        "return_in",
        "return_out",
        "opening",
        "purchase_return",
        "sale_return",
      ],
      payment_method: [
        "cash",
        "card",
        "bank_transfer",
        "credit",
        "mobile_money",
        "split",
        "cheque",
      ],
    },
  },
} as const;
