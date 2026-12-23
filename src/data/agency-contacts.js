// Public contact details from the agencies' websites and listing pages.
const agencyContacts = {
  "sothebysrealty.gr": {
    phone: "+30 210 968 1070",
    contactUrl: "https://sothebysrealty.gr/contact/",
  },
  "parislondonparos.com": {
    phone: "+30 698 564 0958",
    email: "contact@parislondonparos.com",
    contactUrl: "https://www.parislondonparos.com/en/contact",
  },
  "orions.gr": {
    phone: "+30 697 656 9238",
    email: "info@orions.gr",
    contactUrl: "https://www.orions.gr/contact",
  },
};

const listingContacts = {
  "sothebysrealty.gr/properties/blue-wave": {
    name: "George Kasimis",
    role: "Head of Aegean Sales",
    reference: "S7E52G",
  },
  "parislondonparos.com/en/properties/850PLP": {
    reference: "850PLP",
  },
  "orions.gr/property/773": {
    name: "Ioannis Loukis",
    phone: "+30 697 656 9238",
    email: "ioannis@orions.gr",
  },
  "orions.gr/property/1210": {
    name: "Or Kaplan",
    phone: "+30 697 559 5438",
    email: "or@orions.gr",
  },
};

export function listingContact(property) {
  const listing = new URL(property.listingUrl);
  const domain = listing.hostname.replace(/^www\./, "");
  const agency = agencyContacts[domain] || {};
  const known = listingContacts[domain + listing.pathname.replace(/\/+$/, "")] || {};
  const supplied = property.agentContact || {};
  const agent = supplied.name && known.name && supplied.name !== known.name
    ? supplied
    : { ...known, ...supplied };

  return {
    ...agent,
    phone: agent.phone || agency.phone,
    phoneLabel: agent.phone ? "Phone" : "Agency phone",
    email: agent.email || agency.email,
    emailLabel: agent.email ? "Email" : "Agency email",
    contactUrl: agent.contactUrl || agency.contactUrl,
  };
}
