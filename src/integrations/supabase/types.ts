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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      bookings: {
        Row: {
          clinic_id: string
          created_at: string
          date: string
          emergency_event_id: string | null
          emergency_response: string | null
          id: string
          patient_name: string
          patient_phone: string
          slot_end_time: string
          slot_start_time: string
          source: string
          status: string
          token_code: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          created_at?: string
          date: string
          emergency_event_id?: string | null
          emergency_response?: string | null
          id?: string
          patient_name: string
          patient_phone: string
          slot_end_time: string
          slot_start_time: string
          source: string
          status?: string
          token_code?: string
          updated_at?: string
        }
        Update: {
          clinic_id?: string
          created_at?: string
          date?: string
          emergency_event_id?: string | null
          emergency_response?: string | null
          id?: string
          patient_name?: string
          patient_phone?: string
          slot_end_time?: string
          slot_start_time?: string
          source?: string
          status?: string
          token_code?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bookings_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_emergency_event_id_fkey"
            columns: ["emergency_event_id"]
            isOneToOne: false
            referencedRelation: "emergency_events"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_messages: {
        Row: {
          clinic_id: string
          created_at: string
          id: string
          metadata_json: NonNullable<Json>
          patient_phone: string
          sender: string
          text: string
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          created_at?: string
          id?: string
          metadata_json?: NonNullable<Json>
          patient_phone: string
          sender: string
          text: string
        }
        Update: {
          clinic_id?: string
          created_at?: string
          id?: string
          metadata_json?: NonNullable<Json>
          patient_phone?: string
          sender?: string
          text?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      clinic_settings: {
        Row: {
          booking_window_days: number
          doctor_name: string
          id: number
          max_patients_per_slot: number
          name: string
          slot_duration_mins: number
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          booking_window_days?: number
          doctor_name: string
          id?: number
          max_patients_per_slot?: number
          name: string
          slot_duration_mins?: number
          timezone?: string
          updated_at?: string
        }
        Update: {
          booking_window_days?: number
          doctor_name?: string
          id?: number
          max_patients_per_slot?: number
          name?: string
          slot_duration_mins?: number
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      clinics: {
        Row: {
          booking_window_days: number
          created_at: string
          doctor_name: string
          id: string
          max_patients_per_slot: number
          name: string
          owner_id: string | null
          slot_duration_mins: number
          slug: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          booking_window_days?: number
          created_at?: string
          doctor_name: string
          id?: string
          max_patients_per_slot?: number
          name: string
          owner_id?: string | null
          slot_duration_mins?: number
          slug: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          booking_window_days?: number
          created_at?: string
          doctor_name?: string
          id?: string
          max_patients_per_slot?: number
          name?: string
          owner_id?: string | null
          slot_duration_mins?: number
          slug?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      date_overrides: {
        Row: {
          clinic_id: string
          created_at: string
          custom_shifts_json: Json | null
          date: string
          id: string
          is_closed: boolean
          note: string
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          created_at?: string
          custom_shifts_json?: Json | null
          date: string
          id?: string
          is_closed?: boolean
          note?: string
        }
        Update: {
          clinic_id?: string
          created_at?: string
          custom_shifts_json?: Json | null
          date?: string
          id?: string
          is_closed?: boolean
          note?: string
        }
        Relationships: [
          {
            foreignKeyName: "date_overrides_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      emergency_events: {
        Row: {
          blocked_ranges: NonNullable<Json>
          blocked_slots: NonNullable<Json>
          clinic_id: string
          created_at: string
          date: string
          id: string
          is_active: boolean
          reason: string
          scope: string
        }
        ComputedFields: never
        Insert: {
          blocked_ranges?: NonNullable<Json>
          blocked_slots?: NonNullable<Json>
          clinic_id: string
          created_at?: string
          date: string
          id?: string
          is_active?: boolean
          reason?: string
          scope: string
        }
        Update: {
          blocked_ranges?: NonNullable<Json>
          blocked_slots?: NonNullable<Json>
          clinic_id?: string
          created_at?: string
          date?: string
          id?: string
          is_active?: boolean
          reason?: string
          scope?: string
        }
        Relationships: [
          {
            foreignKeyName: "emergency_events_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      patients: {
        Row: {
          clinic_id: string
          created_at: string
          name: string | null
          phone: string
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          created_at?: string
          name?: string | null
          phone: string
        }
        Update: {
          clinic_id?: string
          created_at?: string
          name?: string | null
          phone?: string
        }
        Relationships: [
          {
            foreignKeyName: "patients_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      weekly_schedules: {
        Row: {
          clinic_id: string
          day_of_week: number
          is_open: boolean
          shifts_json: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          day_of_week: number
          is_open?: boolean
          shifts_json?: NonNullable<Json>
        }
        Update: {
          clinic_id?: string
          day_of_week?: number
          is_open?: boolean
          shifts_json?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "weekly_schedules_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      clinic_book: {
        Args: {
          p_clinic: string
          p_date: string
          p_end: string
          p_name: string
          p_phone: string
          p_source: string
          p_start: string
        }
        Returns: Json
      }
      clinic_ensure: {
        Args: { p_doctor: string; p_name: string; p_owner: string }
        Returns: Json
      }
      clinic_move: {
        Args: {
          p_clinic: string
          p_date: string
          p_end: string
          p_id: string
          p_start: string
        }
        Returns: Json
      }
      clinic_seed_samples: { Args: { p_clinic: string }; Returns: undefined }
      clinic_set_status: {
        Args: { p_clinic: string; p_id: string; p_status: string }
        Returns: Json
      }
      clinic_slot_blocked: {
        Args: {
          p_clinic: string
          p_date: string
          p_end: string
          p_start: string
        }
        Returns: boolean
      }
      clinic_trigger_emergency: {
        Args: {
          p_clinic: string
          p_date: string
          p_ranges: Json
          p_reason: string
          p_scope: string
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
