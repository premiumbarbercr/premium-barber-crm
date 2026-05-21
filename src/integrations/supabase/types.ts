export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      admin_reset_log: {
        Row: {
          counts: Json
          deleted_clients: boolean
          executed_at: string
          executed_by: string
          id: string
        }
        Insert: {
          counts?: Json
          deleted_clients?: boolean
          executed_at?: string
          executed_by: string
          id?: string
        }
        Update: {
          counts?: Json
          deleted_clients?: boolean
          executed_at?: string
          executed_by?: string
          id?: string
        }
        Relationships: []
      }
      ai_recommendations: {
        Row: {
          analysis_focus: string
          beard_recommendation: string | null
          client_id: string
          created_at: string
          created_by: string | null
          facial_analysis: string | null
          hair_analysis: string | null
          haircut_recommendation: string
          id: string
          photo_id: string | null
          raw_response: Json | null
          reasoning: string | null
          style_reference_id: string | null
          visit_id: string | null
        }
        Insert: {
          analysis_focus?: string
          beard_recommendation?: string | null
          client_id: string
          created_at?: string
          created_by?: string | null
          facial_analysis?: string | null
          hair_analysis?: string | null
          haircut_recommendation: string
          id?: string
          photo_id?: string | null
          raw_response?: Json | null
          reasoning?: string | null
          style_reference_id?: string | null
          visit_id?: string | null
        }
        Update: {
          analysis_focus?: string
          beard_recommendation?: string | null
          client_id?: string
          created_at?: string
          created_by?: string | null
          facial_analysis?: string | null
          hair_analysis?: string | null
          haircut_recommendation?: string
          id?: string
          photo_id?: string | null
          raw_response?: Json | null
          reasoning?: string | null
          style_reference_id?: string | null
          visit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_recommendations_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_recommendations_photo_id_fkey"
            columns: ["photo_id"]
            isOneToOne: false
            referencedRelation: "client_photos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_recommendations_style_reference_id_fkey"
            columns: ["style_reference_id"]
            isOneToOne: false
            referencedRelation: "style_references"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_recommendations_visit_id_fkey"
            columns: ["visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["id"]
          },
        ]
      }
      app_settings: {
        Row: {
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          updated_by?: string | null
          value: Json
        }
        Update: {
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: []
      }
      appointment_services: {
        Row: {
          appointment_id: string
          created_at: string
          duration_minutes_snapshot: number
          id: string
          price_snapshot: number
          service_id: string | null
          service_name_snapshot: string
        }
        Insert: {
          appointment_id: string
          created_at?: string
          duration_minutes_snapshot?: number
          id?: string
          price_snapshot?: number
          service_id?: string | null
          service_name_snapshot: string
        }
        Update: {
          appointment_id?: string
          created_at?: string
          duration_minutes_snapshot?: number
          id?: string
          price_snapshot?: number
          service_id?: string | null
          service_name_snapshot?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointment_services_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
        ]
      }
      appointments: {
        Row: {
          appointment_date: string
          availability_override: boolean
          availability_override_at: string | null
          availability_override_by: string | null
          availability_override_reason: string | null
          barber_id: string
          cancellation_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          client_id: string
          created_at: string
          created_by: string | null
          end_time: string
          id: string
          notes: string | null
          reopen_reason: string | null
          reopened_at: string | null
          reopened_by: string | null
          source: string
          start_time: string
          status: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          appointment_date: string
          availability_override?: boolean
          availability_override_at?: string | null
          availability_override_by?: string | null
          availability_override_reason?: string | null
          barber_id: string
          cancellation_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          client_id: string
          created_at?: string
          created_by?: string | null
          end_time: string
          id?: string
          notes?: string | null
          reopen_reason?: string | null
          reopened_at?: string | null
          reopened_by?: string | null
          source?: string
          start_time: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          appointment_date?: string
          availability_override?: boolean
          availability_override_at?: string | null
          availability_override_by?: string | null
          availability_override_reason?: string | null
          barber_id?: string
          cancellation_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          client_id?: string
          created_at?: string
          created_by?: string | null
          end_time?: string
          id?: string
          notes?: string | null
          reopen_reason?: string | null
          reopened_at?: string | null
          reopened_by?: string | null
          source?: string
          start_time?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      barber_payments: {
        Row: {
          amount_paid: number
          barber_id: string
          base_revenue: number
          created_at: string
          id: string
          notes: string | null
          paid_at: string
          paid_by: string | null
          period_from: string
          period_to: string
          product_commission: number
          product_count: number
          service_commission: number
          service_count: number
          total_commission: number
          total_revenue: number
          updated_at: string
        }
        Insert: {
          amount_paid?: number
          barber_id: string
          base_revenue?: number
          created_at?: string
          id?: string
          notes?: string | null
          paid_at?: string
          paid_by?: string | null
          period_from: string
          period_to: string
          product_commission?: number
          product_count?: number
          service_commission?: number
          service_count?: number
          total_commission?: number
          total_revenue?: number
          updated_at?: string
        }
        Update: {
          amount_paid?: number
          barber_id?: string
          base_revenue?: number
          created_at?: string
          id?: string
          notes?: string | null
          paid_at?: string
          paid_by?: string | null
          period_from?: string
          period_to?: string
          product_commission?: number
          product_count?: number
          service_commission?: number
          service_count?: number
          total_commission?: number
          total_revenue?: number
          updated_at?: string
        }
        Relationships: []
      }
      barbers: {
        Row: {
          avatar_url: string | null
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          email: string
          full_name: string
          id: string
          is_active: boolean
          language_preference: string
          last_updated_by: string | null
          must_change_password: boolean
          notification_preferences: Json
          phone: string | null
          service_commission_rate: number
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          email: string
          full_name: string
          id: string
          is_active?: boolean
          language_preference?: string
          last_updated_by?: string | null
          must_change_password?: boolean
          notification_preferences?: Json
          phone?: string | null
          service_commission_rate?: number
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          email?: string
          full_name?: string
          id?: string
          is_active?: boolean
          language_preference?: string
          last_updated_by?: string | null
          must_change_password?: boolean
          notification_preferences?: Json
          phone?: string | null
          service_commission_rate?: number
          updated_at?: string
        }
        Relationships: []
      }
      business_settings: {
        Row: {
          anchor_date: string | null
          created_at: string
          id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          anchor_date?: string | null
          created_at?: string
          id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          anchor_date?: string | null
          created_at?: string
          id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      client_photos: {
        Row: {
          client_id: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          is_primary: boolean
          sha256: string | null
          storage_path: string
          uploaded_by: string | null
          visit_id: string | null
        }
        Insert: {
          client_id: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          is_primary?: boolean
          sha256?: string | null
          storage_path: string
          uploaded_by?: string | null
          visit_id?: string | null
        }
        Update: {
          client_id?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          is_primary?: boolean
          sha256?: string | null
          storage_path?: string
          uploaded_by?: string | null
          visit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_photos_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_photos_visit_id_fkey"
            columns: ["visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          assigned_barber_id: string | null
          beard_type: string | null
          client_memory: Json | null
          consultation_summary: Json | null
          created_at: string
          created_by: string | null
          date_of_birth: string | null
          email: string | null
          full_name: string
          hair_profile: Json | null
          hair_type: string | null
          id: string
          instagram: string | null
          notes: string | null
          phone: string | null
          updated_at: string
        }
        Insert: {
          assigned_barber_id?: string | null
          beard_type?: string | null
          client_memory?: Json | null
          consultation_summary?: Json | null
          created_at?: string
          created_by?: string | null
          date_of_birth?: string | null
          email?: string | null
          full_name: string
          hair_profile?: Json | null
          hair_type?: string | null
          id?: string
          instagram?: string | null
          notes?: string | null
          phone?: string | null
          updated_at?: string
        }
        Update: {
          assigned_barber_id?: string | null
          beard_type?: string | null
          client_memory?: Json | null
          consultation_summary?: Json | null
          created_at?: string
          created_by?: string | null
          date_of_birth?: string | null
          email?: string | null
          full_name?: string
          hair_profile?: Json | null
          hair_type?: string | null
          id?: string
          instagram?: string | null
          notes?: string | null
          phone?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "clients_assigned_barber_id_fkey"
            columns: ["assigned_barber_id"]
            isOneToOne: false
            referencedRelation: "barbers"
            referencedColumns: ["id"]
          },
        ]
      }
      closed_sale_items: {
        Row: {
          ai_style_description: string | null
          base_amount: number
          closed_sale_id: string
          commission_amount: number
          commission_owner_barber_id: string | null
          commission_rate: number
          created_at: string
          id: string
          kind: string
          label: string
          line_total: number
          name_snapshot: string | null
          product_id: string | null
          qty: number
          recommended_by_barber_id: string | null
          service_id: string | null
          unit_price: number
          vat_amount: number
        }
        Insert: {
          ai_style_description?: string | null
          base_amount?: number
          closed_sale_id: string
          commission_amount?: number
          commission_owner_barber_id?: string | null
          commission_rate?: number
          created_at?: string
          id?: string
          kind: string
          label: string
          line_total?: number
          name_snapshot?: string | null
          product_id?: string | null
          qty?: number
          recommended_by_barber_id?: string | null
          service_id?: string | null
          unit_price?: number
          vat_amount?: number
        }
        Update: {
          ai_style_description?: string | null
          base_amount?: number
          closed_sale_id?: string
          commission_amount?: number
          commission_owner_barber_id?: string | null
          commission_rate?: number
          created_at?: string
          id?: string
          kind?: string
          label?: string
          line_total?: number
          name_snapshot?: string | null
          product_id?: string | null
          qty?: number
          recommended_by_barber_id?: string | null
          service_id?: string | null
          unit_price?: number
          vat_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "closed_sale_items_closed_sale_id_fkey"
            columns: ["closed_sale_id"]
            isOneToOne: false
            referencedRelation: "closed_sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closed_sale_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closed_sale_items_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
        ]
      }
      closed_sales: {
        Row: {
          apply_tax: boolean
          barber_id: string | null
          base_amount: number
          client_id: string
          closed_at: string
          closed_by: string | null
          created_at: string
          discount_affects_commission: boolean
          discount_amount: number
          discount_authorized_by: string | null
          discount_reason: string | null
          discount_type: string | null
          discount_value: number
          gift_card_id: string | null
          gift_card_redeemed_amount: number
          id: string
          is_gift_card_sale: boolean
          payment_method: string
          payment_splits: Json
          product_commission: number
          product_total: number
          rec_ids: string[]
          service_commission: number
          service_total: number
          ticket_id: string | null
          total_amount: number
          total_commission: number
          vat_amount: number
          visit_id: string | null
        }
        Insert: {
          apply_tax?: boolean
          barber_id?: string | null
          base_amount?: number
          client_id: string
          closed_at?: string
          closed_by?: string | null
          created_at?: string
          discount_affects_commission?: boolean
          discount_amount?: number
          discount_authorized_by?: string | null
          discount_reason?: string | null
          discount_type?: string | null
          discount_value?: number
          gift_card_id?: string | null
          gift_card_redeemed_amount?: number
          id?: string
          is_gift_card_sale?: boolean
          payment_method: string
          payment_splits?: Json
          product_commission?: number
          product_total?: number
          rec_ids?: string[]
          service_commission?: number
          service_total?: number
          ticket_id?: string | null
          total_amount?: number
          total_commission?: number
          vat_amount?: number
          visit_id?: string | null
        }
        Update: {
          apply_tax?: boolean
          barber_id?: string | null
          base_amount?: number
          client_id?: string
          closed_at?: string
          closed_by?: string | null
          created_at?: string
          discount_affects_commission?: boolean
          discount_amount?: number
          discount_authorized_by?: string | null
          discount_reason?: string | null
          discount_type?: string | null
          discount_value?: number
          gift_card_id?: string | null
          gift_card_redeemed_amount?: number
          id?: string
          is_gift_card_sale?: boolean
          payment_method?: string
          payment_splits?: Json
          product_commission?: number
          product_total?: number
          rec_ids?: string[]
          service_commission?: number
          service_total?: number
          ticket_id?: string | null
          total_amount?: number
          total_commission?: number
          vat_amount?: number
          visit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "closed_sales_barber_id_fkey"
            columns: ["barber_id"]
            isOneToOne: false
            referencedRelation: "barbers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closed_sales_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closed_sales_gift_card_id_fkey"
            columns: ["gift_card_id"]
            isOneToOne: false
            referencedRelation: "gift_cards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "closed_sales_visit_id_fkey"
            columns: ["visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_closings: {
        Row: {
          audience: string
          barber_id: string | null
          closing_date: string
          closing_type: string
          generated_at: string
          generated_by: string | null
          id: string
          status: string
          totals: Json
          updated_at: string
          validation_issues: Json
        }
        Insert: {
          audience: string
          barber_id?: string | null
          closing_date: string
          closing_type: string
          generated_at?: string
          generated_by?: string | null
          id?: string
          status?: string
          totals?: Json
          updated_at?: string
          validation_issues?: Json
        }
        Update: {
          audience?: string
          barber_id?: string | null
          closing_date?: string
          closing_type?: string
          generated_at?: string
          generated_by?: string | null
          id?: string
          status?: string
          totals?: Json
          updated_at?: string
          validation_issues?: Json
        }
        Relationships: []
      }
      gift_card_redemptions: {
        Row: {
          amount_redeemed: number
          closed_sale_id: string | null
          gift_card_id: string
          id: string
          redeemed_at: string
          redeemed_by: string
          services_redeemed: Json | null
          ticket_id: string | null
        }
        Insert: {
          amount_redeemed?: number
          closed_sale_id?: string | null
          gift_card_id: string
          id?: string
          redeemed_at?: string
          redeemed_by: string
          services_redeemed?: Json | null
          ticket_id?: string | null
        }
        Update: {
          amount_redeemed?: number
          closed_sale_id?: string | null
          gift_card_id?: string
          id?: string
          redeemed_at?: string
          redeemed_by?: string
          services_redeemed?: Json | null
          ticket_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gift_card_redemptions_closed_sale_id_fkey"
            columns: ["closed_sale_id"]
            isOneToOne: false
            referencedRelation: "closed_sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gift_card_redemptions_gift_card_id_fkey"
            columns: ["gift_card_id"]
            isOneToOne: false
            referencedRelation: "gift_cards"
            referencedColumns: ["id"]
          },
        ]
      }
      gift_cards: {
        Row: {
          code: string
          created_at: string
          expires_at: string
          id: string
          initial_amount: number
          notes: string | null
          redeemed_at: string | null
          redeemed_by: string | null
          remaining_amount: number
          services_json: Json | null
          sold_at: string
          sold_by: string
          sold_closed_sale_id: string | null
          sold_payment_method: string
          sold_to_client_id: string | null
          status: string
          type: string
        }
        Insert: {
          code: string
          created_at?: string
          expires_at?: string
          id?: string
          initial_amount?: number
          notes?: string | null
          redeemed_at?: string | null
          redeemed_by?: string | null
          remaining_amount?: number
          services_json?: Json | null
          sold_at?: string
          sold_by: string
          sold_closed_sale_id?: string | null
          sold_payment_method: string
          sold_to_client_id?: string | null
          status?: string
          type: string
        }
        Update: {
          code?: string
          created_at?: string
          expires_at?: string
          id?: string
          initial_amount?: number
          notes?: string | null
          redeemed_at?: string | null
          redeemed_by?: string | null
          remaining_amount?: number
          services_json?: Json | null
          sold_at?: string
          sold_by?: string
          sold_closed_sale_id?: string | null
          sold_payment_method?: string
          sold_to_client_id?: string | null
          status?: string
          type?: string
        }
        Relationships: []
      }
      internal_message_reads: {
        Row: {
          message_id: string
          read_at: string
          user_id: string
        }
        Insert: {
          message_id: string
          read_at?: string
          user_id: string
        }
        Update: {
          message_id?: string
          read_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "internal_message_reads_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "internal_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      internal_messages: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          audience_type: string | null
          barber_id: string | null
          closing_date: string | null
          content: string
          created_at: string
          created_by: string | null
          dedup_key: string | null
          edited_at: string | null
          edited_by: string | null
          icon: string | null
          id: string
          is_important: boolean
          metadata: Json | null
          priority: string
          source: string
          title: string
          type: Database["public"]["Enums"]["internal_message_type"]
          updated_at: string
          visible_to_roles: Database["public"]["Enums"]["app_role"][]
          visible_to_user_id: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          audience_type?: string | null
          barber_id?: string | null
          closing_date?: string | null
          content: string
          created_at?: string
          created_by?: string | null
          dedup_key?: string | null
          edited_at?: string | null
          edited_by?: string | null
          icon?: string | null
          id?: string
          is_important?: boolean
          metadata?: Json | null
          priority?: string
          source?: string
          title: string
          type?: Database["public"]["Enums"]["internal_message_type"]
          updated_at?: string
          visible_to_roles?: Database["public"]["Enums"]["app_role"][]
          visible_to_user_id?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          audience_type?: string | null
          barber_id?: string | null
          closing_date?: string | null
          content?: string
          created_at?: string
          created_by?: string | null
          dedup_key?: string | null
          edited_at?: string | null
          edited_by?: string | null
          icon?: string | null
          id?: string
          is_important?: boolean
          metadata?: Json | null
          priority?: string
          source?: string
          title?: string
          type?: Database["public"]["Enums"]["internal_message_type"]
          updated_at?: string
          visible_to_roles?: Database["public"]["Enums"]["app_role"][]
          visible_to_user_id?: string | null
        }
        Relationships: []
      }
      message_reads: {
        Row: {
          message_id: string
          read_at: string
          user_id: string
        }
        Insert: {
          message_id: string
          read_at?: string
          user_id: string
        }
        Update: {
          message_id?: string
          read_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_reads_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      message_threads: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          barber_id: string | null
          client_id: string
          created_at: string
          id: string
          last_message_at: string
          recommendation_id: string | null
          resolved_at: string | null
          resolved_by: string | null
          updated_at: string
          visit_id: string | null
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          barber_id?: string | null
          client_id: string
          created_at?: string
          id?: string
          last_message_at?: string
          recommendation_id?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          updated_at?: string
          visit_id?: string | null
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          barber_id?: string | null
          client_id?: string
          created_at?: string
          id?: string
          last_message_at?: string
          recommendation_id?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          updated_at?: string
          visit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "message_threads_barber_id_fkey"
            columns: ["barber_id"]
            isOneToOne: false
            referencedRelation: "barbers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_threads_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_threads_recommendation_id_fkey"
            columns: ["recommendation_id"]
            isOneToOne: false
            referencedRelation: "sales_recommendations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_threads_visit_id_fkey"
            columns: ["visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          body: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          sender_id: string
          thread_id: string
        }
        Insert: {
          body: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          sender_id: string
          thread_id: string
        }
        Update: {
          body?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          sender_id?: string
          thread_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "message_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          data: Json | null
          id: string
          read_at: string | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          data?: Json | null
          id?: string
          read_at?: string | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          data?: Json | null
          id?: string
          read_at?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      payroll_adjustments: {
        Row: {
          adjustment_type: string
          amount: number
          barber_id: string
          closed_sale_item_id: string | null
          created_at: string
          created_by: string
          id: string
          new_value: Json | null
          old_value: Json | null
          period_from: string
          period_to: string
          reason: string
        }
        Insert: {
          adjustment_type: string
          amount?: number
          barber_id: string
          closed_sale_item_id?: string | null
          created_at?: string
          created_by: string
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          period_from: string
          period_to: string
          reason: string
        }
        Update: {
          adjustment_type?: string
          amount?: number
          barber_id?: string
          closed_sale_item_id?: string | null
          created_at?: string
          created_by?: string
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          period_from?: string
          period_to?: string
          reason?: string
        }
        Relationships: []
      }
      product_sales: {
        Row: {
          client_id: string
          created_at: string
          id: string
          price_at_sale: number | null
          product_id: string
          recommendation_id: string
          sold_by: string | null
          visit_id: string | null
        }
        Insert: {
          client_id: string
          created_at?: string
          id?: string
          price_at_sale?: number | null
          product_id: string
          recommendation_id: string
          sold_by?: string | null
          visit_id?: string | null
        }
        Update: {
          client_id?: string
          created_at?: string
          id?: string
          price_at_sale?: number | null
          product_id?: string
          recommendation_id?: string
          sold_by?: string | null
          visit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_sales_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_sales_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_sales_recommendation_id_fkey"
            columns: ["recommendation_id"]
            isOneToOne: false
            referencedRelation: "ai_recommendations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_sales_visit_id_fkey"
            columns: ["visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          brand: string | null
          category: string
          created_at: string
          description: string | null
          id: string
          image_url: string | null
          is_active: boolean
          low_stock_threshold: number
          name: string
          price: number | null
          price_colones: number | null
          product_type: string | null
          stock_qty: number
          updated_at: string
        }
        Insert: {
          brand?: string | null
          category: string
          created_at?: string
          description?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          low_stock_threshold?: number
          name: string
          price?: number | null
          price_colones?: number | null
          product_type?: string | null
          stock_qty?: number
          updated_at?: string
        }
        Update: {
          brand?: string | null
          category?: string
          created_at?: string
          description?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          low_stock_threshold?: number
          name?: string
          price?: number | null
          price_colones?: number | null
          product_type?: string | null
          stock_qty?: number
          updated_at?: string
        }
        Relationships: []
      }
      recommended_products: {
        Row: {
          created_at: string
          id: string
          product_id: string
          reason: string | null
          recommendation_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          product_id: string
          reason?: string | null
          recommendation_id: string
        }
        Update: {
          created_at?: string
          id?: string
          product_id?: string
          reason?: string | null
          recommendation_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "recommended_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recommended_products_recommendation_id_fkey"
            columns: ["recommendation_id"]
            isOneToOne: false
            referencedRelation: "ai_recommendations"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_recommendation_items: {
        Row: {
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          id: string
          price_at_sale: number | null
          product_id: string
          reason: string | null
          sales_recommendation_id: string
          sold_status: string
          updated_at: string
        }
        Insert: {
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          id?: string
          price_at_sale?: number | null
          product_id: string
          reason?: string | null
          sales_recommendation_id: string
          sold_status?: string
          updated_at?: string
        }
        Update: {
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          id?: string
          price_at_sale?: number | null
          product_id?: string
          reason?: string | null
          sales_recommendation_id?: string
          sold_status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_recommendation_items_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "barbers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_recommendation_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_recommendation_items_sales_recommendation_id_fkey"
            columns: ["sales_recommendation_id"]
            isOneToOne: false
            referencedRelation: "sales_recommendations"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_recommendations: {
        Row: {
          ai_style_description: string | null
          barber_id: string | null
          barber_notes: string | null
          client_id: string
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          id: string
          reception_notes: string | null
          recommendation_id: string | null
          recommended_service: string | null
          service_confirmed: boolean | null
          service_id: string | null
          service_price_at_sale: number | null
          service_price_override: number | null
          status: string
          updated_at: string
          visit_id: string | null
        }
        Insert: {
          ai_style_description?: string | null
          barber_id?: string | null
          barber_notes?: string | null
          client_id: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          id?: string
          reception_notes?: string | null
          recommendation_id?: string | null
          recommended_service?: string | null
          service_confirmed?: boolean | null
          service_id?: string | null
          service_price_at_sale?: number | null
          service_price_override?: number | null
          status?: string
          updated_at?: string
          visit_id?: string | null
        }
        Update: {
          ai_style_description?: string | null
          barber_id?: string | null
          barber_notes?: string | null
          client_id?: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          id?: string
          reception_notes?: string | null
          recommendation_id?: string | null
          recommended_service?: string | null
          service_confirmed?: boolean | null
          service_id?: string | null
          service_price_at_sale?: number | null
          service_price_override?: number | null
          status?: string
          updated_at?: string
          visit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sales_recommendations_barber_id_fkey"
            columns: ["barber_id"]
            isOneToOne: false
            referencedRelation: "barbers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_recommendations_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_recommendations_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "barbers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_recommendations_recommendation_id_fkey"
            columns: ["recommendation_id"]
            isOneToOne: false
            referencedRelation: "ai_recommendations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_recommendations_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_recommendations_visit_id_fkey"
            columns: ["visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["id"]
          },
        ]
      }
      service_barbers: {
        Row: {
          barber_id: string
          created_at: string
          id: string
          service_id: string
        }
        Insert: {
          barber_id: string
          created_at?: string
          id?: string
          service_id: string
        }
        Update: {
          barber_id?: string
          created_at?: string
          id?: string
          service_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_barbers_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
        ]
      }
      service_categories: {
        Row: {
          color: string | null
          created_at: string
          icon: string | null
          id: string
          is_active: boolean
          name: string
          slug: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          color?: string | null
          created_at?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          name: string
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          color?: string | null
          created_at?: string
          icon?: string | null
          id?: string
          is_active?: boolean
          name?: string
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      services: {
        Row: {
          archived_at: string | null
          category: string
          category_id: string | null
          color_tag: string | null
          commission_percent: number
          created_at: string
          default_price: number
          description: string | null
          duration_minutes: number | null
          id: string
          is_active: boolean
          is_combo: boolean
          name: string
          online_booking: boolean
          price_colones: number | null
          updated_at: string
          visible_in_agenda: boolean
        }
        Insert: {
          archived_at?: string | null
          category: string
          category_id?: string | null
          color_tag?: string | null
          commission_percent?: number
          created_at?: string
          default_price?: number
          description?: string | null
          duration_minutes?: number | null
          id?: string
          is_active?: boolean
          is_combo?: boolean
          name: string
          online_booking?: boolean
          price_colones?: number | null
          updated_at?: string
          visible_in_agenda?: boolean
        }
        Update: {
          archived_at?: string | null
          category?: string
          category_id?: string | null
          color_tag?: string | null
          commission_percent?: number
          created_at?: string
          default_price?: number
          description?: string | null
          duration_minutes?: number | null
          id?: string
          is_active?: boolean
          is_combo?: boolean
          name?: string
          online_booking?: boolean
          price_colones?: number | null
          updated_at?: string
          visible_in_agenda?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "services_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "service_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      style_reference_products: {
        Row: {
          created_at: string
          id: string
          product_id: string
          style_reference_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          product_id: string
          style_reference_id: string
        }
        Update: {
          created_at?: string
          id?: string
          product_id?: string
          style_reference_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "style_reference_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "style_reference_products_style_reference_id_fkey"
            columns: ["style_reference_id"]
            isOneToOne: false
            referencedRelation: "style_references"
            referencedColumns: ["id"]
          },
        ]
      }
      style_references: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          category: string
          color_tone: string
          created_at: string
          created_by: string | null
          hair_density: string
          hair_length: string
          hair_texture: string
          hairline: string
          id: string
          is_active: boolean
          notes: string | null
          realism_level: string
          rejected_at: string | null
          rejected_by: string | null
          rejection_reason: string | null
          source: string
          status: string
          storage_path: string
          submitted_by: string | null
          tags: string[]
          title: string
          updated_at: string
          usage_count: number
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          category: string
          color_tone?: string
          created_at?: string
          created_by?: string | null
          hair_density?: string
          hair_length: string
          hair_texture?: string
          hairline?: string
          id?: string
          is_active?: boolean
          notes?: string | null
          realism_level?: string
          rejected_at?: string | null
          rejected_by?: string | null
          rejection_reason?: string | null
          source?: string
          status?: string
          storage_path: string
          submitted_by?: string | null
          tags?: string[]
          title: string
          updated_at?: string
          usage_count?: number
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          category?: string
          color_tone?: string
          created_at?: string
          created_by?: string | null
          hair_density?: string
          hair_length?: string
          hair_texture?: string
          hairline?: string
          id?: string
          is_active?: boolean
          notes?: string | null
          realism_level?: string
          rejected_at?: string | null
          rejected_by?: string | null
          rejection_reason?: string | null
          source?: string
          status?: string
          storage_path?: string
          submitted_by?: string | null
          tags?: string[]
          title?: string
          updated_at?: string
          usage_count?: number
        }
        Relationships: []
      }
      ticket_edit_log: {
        Row: {
          action: string
          after_data: Json | null
          before_data: Json | null
          edited_at: string
          edited_by: string | null
          id: string
          item_id: string | null
          item_label: string | null
          ticket_id: string
        }
        Insert: {
          action: string
          after_data?: Json | null
          before_data?: Json | null
          edited_at?: string
          edited_by?: string | null
          id?: string
          item_id?: string | null
          item_label?: string | null
          ticket_id: string
        }
        Update: {
          action?: string
          after_data?: Json | null
          before_data?: Json | null
          edited_at?: string
          edited_by?: string | null
          id?: string
          item_id?: string | null
          item_label?: string | null
          ticket_id?: string
        }
        Relationships: []
      }
      ticket_items: {
        Row: {
          base_amount: number
          category_snapshot: string | null
          commission_amount: number
          commission_owner_barber_id: string | null
          commission_rate: number
          created_at: string
          id: string
          kind: string
          label: string
          line_total: number
          name_snapshot: string | null
          product_id: string | null
          qty: number
          recommended_by_barber_id: string | null
          service_id: string | null
          ticket_id: string
          unit_price: number
          vat_amount: number
        }
        Insert: {
          base_amount?: number
          category_snapshot?: string | null
          commission_amount?: number
          commission_owner_barber_id?: string | null
          commission_rate?: number
          created_at?: string
          id?: string
          kind: string
          label: string
          line_total?: number
          name_snapshot?: string | null
          product_id?: string | null
          qty?: number
          recommended_by_barber_id?: string | null
          service_id?: string | null
          ticket_id: string
          unit_price?: number
          vat_amount?: number
        }
        Update: {
          base_amount?: number
          category_snapshot?: string | null
          commission_amount?: number
          commission_owner_barber_id?: string | null
          commission_rate?: number
          created_at?: string
          id?: string
          kind?: string
          label?: string
          line_total?: number
          name_snapshot?: string | null
          product_id?: string | null
          qty?: number
          recommended_by_barber_id?: string | null
          service_id?: string | null
          ticket_id?: string
          unit_price?: number
          vat_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "ticket_items_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      tickets: {
        Row: {
          ai_recommendation_id: string | null
          appointment_date: string
          appointment_id: string | null
          appointment_time: string
          barber_id: string | null
          cancellation_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          client_id: string
          closed_at: string | null
          closed_by: string | null
          closed_sale_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          discount_affects_commission: boolean
          discount_amount: number
          discount_applied_at: string | null
          discount_applied_by: string | null
          discount_authorized_by: string | null
          discount_reason: string | null
          discount_type: string | null
          discount_value: number
          edited_at: string | null
          edited_by: string | null
          gift_card_amount_applied: number
          gift_card_id: string | null
          id: string
          notes: string | null
          paid_at: string | null
          product_total: number
          ready_at: string | null
          recommendation_id: string | null
          seen_by_reception_at: string | null
          service_total: number
          source: string
          started_at: string
          status: string
          total_amount: number
          updated_at: string
          visit_id: string | null
        }
        Insert: {
          ai_recommendation_id?: string | null
          appointment_date?: string
          appointment_id?: string | null
          appointment_time?: string
          barber_id?: string | null
          cancellation_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          client_id: string
          closed_at?: string | null
          closed_by?: string | null
          closed_sale_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          discount_affects_commission?: boolean
          discount_amount?: number
          discount_applied_at?: string | null
          discount_applied_by?: string | null
          discount_authorized_by?: string | null
          discount_reason?: string | null
          discount_type?: string | null
          discount_value?: number
          edited_at?: string | null
          edited_by?: string | null
          gift_card_amount_applied?: number
          gift_card_id?: string | null
          id?: string
          notes?: string | null
          paid_at?: string | null
          product_total?: number
          ready_at?: string | null
          recommendation_id?: string | null
          seen_by_reception_at?: string | null
          service_total?: number
          source?: string
          started_at?: string
          status?: string
          total_amount?: number
          updated_at?: string
          visit_id?: string | null
        }
        Update: {
          ai_recommendation_id?: string | null
          appointment_date?: string
          appointment_id?: string | null
          appointment_time?: string
          barber_id?: string | null
          cancellation_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          client_id?: string
          closed_at?: string | null
          closed_by?: string | null
          closed_sale_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          discount_affects_commission?: boolean
          discount_amount?: number
          discount_applied_at?: string | null
          discount_applied_by?: string | null
          discount_authorized_by?: string | null
          discount_reason?: string | null
          discount_type?: string | null
          discount_value?: number
          edited_at?: string | null
          edited_by?: string | null
          gift_card_amount_applied?: number
          gift_card_id?: string | null
          id?: string
          notes?: string | null
          paid_at?: string | null
          product_total?: number
          ready_at?: string | null
          recommendation_id?: string | null
          seen_by_reception_at?: string | null
          service_total?: number
          source?: string
          started_at?: string
          status?: string
          total_amount?: number
          updated_at?: string
          visit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tickets_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tickets_gift_card_id_fkey"
            columns: ["gift_card_id"]
            isOneToOne: false
            referencedRelation: "gift_cards"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      visits: {
        Row: {
          barber_id: string | null
          client_id: string
          created_at: string
          id: string
          notes: string | null
          services: string[]
          visit_date: string
        }
        Insert: {
          barber_id?: string | null
          client_id: string
          created_at?: string
          id?: string
          notes?: string | null
          services?: string[]
          visit_date?: string
        }
        Update: {
          barber_id?: string | null
          client_id?: string
          created_at?: string
          id?: string
          notes?: string | null
          services?: string[]
          visit_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "visits_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _gc_append_audit: {
        Args: { p_card_id: string; p_line: string }
        Returns: undefined
      }
      adjust_gift_card_balance: {
        Args: { p_card_id: string; p_new_remaining: number; p_reason: string }
        Returns: Json
      }
      admin_close_barber: {
        Args: { p_barber_id: string; p_date: string }
        Returns: Json
      }
      admin_close_barber_v2: {
        Args: { p_barber_id: string; p_date: string }
        Returns: Json
      }
      admin_close_general: { Args: { p_date: string }; Returns: Json }
      admin_close_general_v2: {
        Args: { p_date: string; p_force?: boolean }
        Returns: Json
      }
      admin_closing_validation: { Args: { p_date: string }; Returns: Json }
      apply_ticket_discount: {
        Args: {
          p_affects_commission?: boolean
          p_authorized_by: string
          p_reason: string
          p_ticket_id: string
          p_type: string
          p_value: number
        }
        Returns: Json
      }
      business_day: { Args: { ts?: string }; Returns: string }
      cancel_gift_card: {
        Args: { p_card_id: string; p_reason: string }
        Returns: Json
      }
      cancel_ticket: {
        Args: { p_reason: string; p_ticket_id: string }
        Returns: undefined
      }
      cleanup_duplicate_barber_payments: { Args: never; Returns: number }
      clear_ticket_discount: {
        Args: { p_ticket_id: string }
        Returns: undefined
      }
      close_pos_sale: {
        Args: { p_payment_method: string; p_rec_ids: string[] }
        Returns: Json
      }
      close_ticket_sale:
        | {
            Args: { p_payment_method: string; p_ticket_id: string }
            Returns: Json
          }
        | {
            Args: {
              p_payment_method: string
              p_payment_splits?: Json
              p_remove_iva?: boolean
              p_ticket_id: string
            }
            Returns: Json
          }
      cr_day_bounds: {
        Args: { p_date: string }
        Returns: {
          day_end: string
          day_start: string
        }[]
      }
      extend_gift_card_expiration: {
        Args: { p_card_id: string; p_new_expires_at: string; p_reason: string }
        Returns: Json
      }
      format_crc: { Args: { p_amount: number }; Returns: string }
      generate_gift_card_code: { Args: never; Returns: string }
      get_admin_barber_detail: {
        Args: { p_barber_id: string; p_from: string; p_to: string }
        Returns: Json
      }
      get_admin_financials: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      get_admin_financials_v2: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      get_barber_payroll: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      get_barber_payroll_daily: {
        Args: { p_barber_id: string; p_from: string; p_to: string }
        Returns: Json
      }
      get_barber_payroll_detail: {
        Args: { p_barber_id: string; p_from: string; p_to: string }
        Returns: Json
      }
      get_client_secure: { Args: { p_client_id: string }; Returns: Json }
      get_daily_services_by_barber: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      get_daily_services_by_barber_v2: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      get_my_earnings: { Args: { p_from: string; p_to: string }; Returns: Json }
      get_my_earnings_v2: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      get_recommendation_analytics: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_staff: { Args: { _user_id: string }; Returns: boolean }
      list_daily_closings: {
        Args: { p_from: string; p_to: string }
        Returns: {
          audience: string
          barber_id: string | null
          closing_date: string
          closing_type: string
          generated_at: string
          generated_by: string | null
          id: string
          status: string
          totals: Json
          updated_at: string
          validation_issues: Json
        }[]
        SetofOptions: {
          from: "*"
          to: "daily_closings"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      mark_appointment_ready_to_charge: {
        Args: { p_appointment_id: string }
        Returns: string
      }
      mark_ready_tickets_seen: { Args: never; Returns: number }
      migrate_sales_recommendation_to_ticket: {
        Args: { p_rec_id: string }
        Returns: string
      }
      notify_users_with_role: {
        Args: {
          p_body: string
          p_data?: Json
          p_role: Database["public"]["Enums"]["app_role"]
          p_title: string
          p_type: string
        }
        Returns: undefined
      }
      post_activity_card: {
        Args: {
          p_activity_kind: string
          p_barber_id?: string
          p_content: string
          p_dedup_key?: string
          p_icon: string
          p_metadata?: Json
          p_priority: string
          p_title: string
          p_type: Database["public"]["Enums"]["internal_message_type"]
          p_visible_to_roles?: Database["public"]["Enums"]["app_role"][]
        }
        Returns: undefined
      }
      post_system_message:
        | {
            Args: {
              p_content: string
              p_dedup_key: string
              p_icon: string
              p_metadata?: Json
              p_priority: string
              p_title: string
              p_type: Database["public"]["Enums"]["internal_message_type"]
            }
            Returns: string
          }
        | {
            Args: {
              p_content: string
              p_dedup_key: string
              p_icon: string
              p_metadata?: Json
              p_priority: string
              p_title: string
              p_type: Database["public"]["Enums"]["internal_message_type"]
              p_visible_to_roles?: Database["public"]["Enums"]["app_role"][]
            }
            Returns: string
          }
        | {
            Args: {
              p_content: string
              p_dedup_key: string
              p_icon: string
              p_metadata?: Json
              p_priority: string
              p_title: string
              p_type: Database["public"]["Enums"]["internal_message_type"]
              p_visible_to_roles?: Database["public"]["Enums"]["app_role"][]
              p_visible_to_user_id?: string
            }
            Returns: string
          }
      reception_cash_summary_v2: { Args: { p_date: string }; Returns: Json }
      reception_close_operational_v2: {
        Args: { p_date: string }
        Returns: Json
      }
      reception_close_with_variance_v2: {
        Args: { p_cash_counted: number; p_date: string; p_note?: string }
        Returns: Json
      }
      request_my_eod_close: { Args: never; Returns: Json }
      request_my_eod_close_v2: { Args: never; Returns: Json }
      reset_demo_data: { Args: { p_delete_clients?: boolean }; Returns: Json }
      reset_operational_test_data: { Args: never; Returns: Json }
      run_system_alerts: { Args: { p_include_eod?: boolean }; Returns: Json }
      search_clients: {
        Args: { p_limit?: number; p_search?: string }
        Returns: Json
      }
      sell_gift_card: {
        Args: {
          p_amount: number
          p_client_id: string
          p_expires_at: string
          p_notes?: string
          p_payment_method: string
          p_services: Json
          p_type: string
        }
        Returns: Json
      }
      set_ticket_item_barber: {
        Args: { p_barber_id: string; p_item_id: string }
        Returns: undefined
      }
      start_service_from_appointment: {
        Args: { p_appointment_id: string }
        Returns: string
      }
    }
    Enums: {
      app_role: "admin" | "barber" | "receptionist"
      internal_message_type:
        | "general"
        | "inventory"
        | "alert"
        | "operational"
        | "daily_closing"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "barber", "receptionist"],
      internal_message_type: [
        "general",
        "inventory",
        "alert",
        "operational",
        "daily_closing",
      ],
    },
  },
} as const
