'use client';

import ComplaintRecover from '../../../components/complaints/ComplaintRecover.js';

// Public: recover a complaint reference number by email (DEF-10 D). Linked from "Forgot your reference number?" on
// /complaint/status. The answer is always the same sentence, so the page never reveals whether an email is on file.
export default function ComplaintRecoverPage() {
  return <ComplaintRecover />;
}
