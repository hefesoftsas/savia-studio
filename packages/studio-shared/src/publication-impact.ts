/** Metadata for a publication review. Never includes record values or workflow definitions. */
export type PublicationImpact = {
  valid: boolean;
  changed: number;
  total: number;
  errors?: { id: string; error: string }[];
  // Older Studio servers omit these details.
  presentationOnly?: boolean;
  syncRecords?: number;
  changedFields?: string[];
  nativeWorkflows?: {
    total: number;
    items: {
      name: string;
      watchedFields: string[];
      removedFields: string[];
    }[];
  };
};
