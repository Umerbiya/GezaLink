/** Payload collected by the "Contact Agent" form. (project.md §2.6.2) */
export interface LeadInput {
  listingId: string;
  /** Lead.prospect_name */
  name: string;
  /** Lead.prospect_contact (Ethiopian phone) */
  phone: string;
  /** Optional email (diaspora leads, project.md §6.8) */
  email?: string;
  /** Lead.message */
  notes?: string;
  /** Drives the "Call Now" priority badge (project.md §2.6.4, §6.8) */
  allowDirectCall: boolean;
  /** Lead.tc_accepted_at — mandatory anti-bypass acknowledgement */
  tcAccepted: boolean;
}

/** Contact channels revealed to the tenant after a successful submission. (project.md §2.6.4) */
export interface RevealedContact {
  whatsappUrl?: string;
  telegramUrl?: string;
  phone?: string;
  agentName: string;
}
