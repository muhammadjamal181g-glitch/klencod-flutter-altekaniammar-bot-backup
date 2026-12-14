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
      bot_admin_codes: {
        Row: {
          code: string
          created_at: string
          expires_at: string
          used_at: string | null
          used_by: number | null
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          expires_at: string
          used_at?: string | null
          used_by?: number | null
        }
        Update: {
          code?: string
          created_at?: string
          expires_at?: string
          used_at?: string | null
          used_by?: number | null
        }
        Relationships: []
      }
      bot_admins: {
        Row: {
          added_at: string
          first_name: string | null
          user_id: number
          username: string | null
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          first_name?: string | null
          user_id: number
          username?: string | null
        }
        Update: {
          added_at?: string
          first_name?: string | null
          user_id?: number
          username?: string | null
        }
        Relationships: []
      }
      bot_files: {
        Row: {
          created_at: string
          file_id: string
          file_size: number | null
          file_type: string
          file_unique_id: string | null
          id: string
          last_requested_at: string | null
          mime_type: string | null
          name: string
          name_key: string
          request_count: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          file_id: string
          file_size?: number | null
          file_type?: string
          file_unique_id?: string | null
          id?: string
          last_requested_at?: string | null
          mime_type?: string | null
          name: string
          name_key: string
          request_count?: number
        }
        Update: {
          created_at?: string
          file_id?: string
          file_size?: number | null
          file_type?: string
          file_unique_id?: string | null
          id?: string
          last_requested_at?: string | null
          mime_type?: string | null
          name?: string
          name_key?: string
          request_count?: number
        }
        Relationships: []
      }
      bot_groups: {
        Row: {
          active: boolean
          added_at: string
          chat_id: number
          chat_type: string | null
          last_seen_at: string
          title: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          added_at?: string
          chat_id: number
          chat_type?: string | null
          last_seen_at?: string
          title?: string | null
        }
        Update: {
          active?: boolean
          added_at?: string
          chat_id?: number
          chat_type?: string | null
          last_seen_at?: string
          title?: string | null
        }
        Relationships: []
      }
      bot_settings: {
        Row: {
          key: string
          updated_at: string
          value: string
        }
        ComputedFields: never
        Insert: {
          key: string
          updated_at?: string
          value: string
        }
        Update: {
          key?: string
          updated_at?: string
          value?: string
        }
        Relationships: []
      }
      bot_state: {
        Row: {
          payload: NonNullable<Json>
          state: string
          updated_at: string
          user_id: number
        }
        ComputedFields: never
        Insert: {
          payload?: NonNullable<Json>
          state: string
          updated_at?: string
          user_id: number
        }
        Update: {
          payload?: NonNullable<Json>
          state?: string
          updated_at?: string
          user_id?: number
        }
        Relationships: []
      }
      bot_updates: {
        Row: {
          created_at: string
          update_id: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          update_id: number
        }
        Update: {
          created_at?: string
          update_id?: number
        }
        Relationships: []
      }
      bot_users: {
        Row: {
          created_at: string
          first_name: string | null
          message_count: number
          phone: string | null
          status: string
          updated_at: string
          user_id: number
          username: string | null
          verified_at: string | null
          verify_code: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          first_name?: string | null
          message_count?: number
          phone?: string | null
          status?: string
          updated_at?: string
          user_id: number
          username?: string | null
          verified_at?: string | null
          verify_code?: string | null
        }
        Update: {
          created_at?: string
          first_name?: string | null
          message_count?: number
          phone?: string | null
          status?: string
          updated_at?: string
          user_id?: number
          username?: string | null
          verified_at?: string | null
          verify_code?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      bot_record_request: { Args: { _file_id: string }; Returns: undefined }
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
