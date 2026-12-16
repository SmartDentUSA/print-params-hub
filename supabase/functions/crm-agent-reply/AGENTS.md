# SDR delivery
- Resin store-link replies attach the exact identified product's public catalog image via product-photo.ts, with a unique linked resin fallback; media failures never block text and no model-supplied, private or generic store image is sent.
- Use the channel's native image attachment in the existing conversation; record only successful photo sends and retain normal price/coupon/link segments so no customer receives a fabricated preview or loses their answer.
# Team handoff gate
- Before any commercial handoff, `teamGate` (logic.ts) runs: a requested product absent from the official catalog never becomes a lead or deal (the contact is told Smart Dent does not sell it and what it does sell), and e-mail is mandatory for team handoff and demo slot offers: without it the SDR asks (and asks again) and registers nothing; once the contact writes it, the pending handoff runs on that turn. Keeps off-portfolio requests out of Vendas and leads identifiable.
