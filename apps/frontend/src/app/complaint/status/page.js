'use client';

import ComplaintStatus from '../../../components/complaints/ComplaintStatus.js';

// Public: check a complaint's status by reference (CC033, DEF-10 C). A link from an email opens it filled in through the fragment
// (#ref=...), which the page reads and removes. An older ?ref= link is read and removed the same way; the lookup itself is always a
// POST, so the reference is never put into a URL by this page.
export default function ComplaintStatusPage() {
  return <ComplaintStatus />;
}
