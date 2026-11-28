/** Serializadores do formato legado (compatível com o frontend atual). */
export function legacyProfessional(r) {
  return {
    id: r.id,
    name: r.owner_name,
    email: r.email,
    phone: r.phone,
    slug: r.slug,
    business: r.display_name,
    bio: r.bio,
    photo: r.photo,
    auto_approve: r.auto_approve,
    schedule: r.schedule,
    category: r.category,
    city: r.city,
  };
}

export function legacyPublicProfile(r) {
  return {
    id: r.id,
    name: r.owner_name,
    business: r.display_name,
    slug: r.slug,
    bio: r.bio,
    photo: r.photo,
    phone: r.show_phone ? r.public_phone : '',
    auto_approve: r.auto_approve,
    category: r.category,
    city: r.city,
  };
}

export function legacyService(row) {
  return {
    id: row.id,
    professional_id: row.provider_id,
    name: row.name,
    description: row.description,
    duration: row.duration_minutes,
    price: (row.price_cents ?? 0) / 100,
    active: row.active,
    color: row.color,
  };
}

export function legacyClientAccount(user) {
  return { id: user.id, name: user.name, email: user.email, phone: user.phone ?? '' };
}
