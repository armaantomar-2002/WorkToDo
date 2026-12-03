import raw from './categories.json';

export interface CategoryDef { id: number; code: string; name: string; domain: string; typicalMinutes: number; defaultSplittable: boolean }
export const CATEGORIES = raw as CategoryDef[];
export const DOMAIN_LABEL: Record<string, string> = {
  education: 'Education', professional: 'Work & professional', personal_development: 'Personal development', household: 'Household', health_fitness: 'Health & fitness',
  shopping_errands: 'Shopping & errands', travel_commute: 'Travel & commute', family_caregiving: 'Family & caregiving', financial_admin: 'Money & admin',
  entertainment: 'Entertainment', digital: 'Digital life', wellness: 'Wellness',
};
export const domainLabel = (d: string) => DOMAIN_LABEL[d] ?? d.charAt(0).toUpperCase() + d.slice(1);
export const categoryById = (id: number | null | undefined) => CATEGORIES.find((c) => c.id === id) ?? null;
export function categoriesByDomain(): { domain: string; label: string; items: CategoryDef[] }[] {
  const order: string[] = []; const map = new Map<string, CategoryDef[]>();
  for (const c of CATEGORIES) { if (!map.has(c.domain)) { map.set(c.domain, []); order.push(c.domain); } map.get(c.domain)!.push(c); }
  return order.map((d) => ({ domain: d, label: domainLabel(d), items: map.get(d)! }));
}
/** Default category suggestions by profession (used only to pre-select defaults; never changes ranking). */
export const PROFESSION_DEFAULT_CATEGORY: Record<string, number> = { student: 1, employee: 6, business: 9, freelancer: 9, other: 22 };
export const PROFESSIONS: { value: 'student' | 'employee' | 'business' | 'freelancer' | 'other'; label: string }[] = [
  { value: 'student', label: 'Student' }, { value: 'employee', label: 'Employee' }, { value: 'business', label: 'Business owner' }, { value: 'freelancer', label: 'Freelancer' }, { value: 'other', label: 'Other' },
];
