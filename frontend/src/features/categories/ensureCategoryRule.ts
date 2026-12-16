import { ApiError, createRuleCategory, getCategories, saveKeyword } from '../../api';

export async function ensureCategoryRule(name: string, keyword: string): Promise<void> {
  const findCategory = async () => (await getCategories())
    .find((category) => category.name.toLowerCase() === name.toLowerCase());
  let category = await findCategory();
  if (!category) {
    try {
      category = await createRuleCategory(name);
    } catch (failure) {
      if (!(failure instanceof ApiError) || failure.status !== 409) throw failure;
      category = await findCategory();
      if (!category) throw failure;
    }
  }
  if (category.keywords.some((entry) => entry.keyword.toLowerCase() === keyword.toLowerCase())) return;
  try {
    await saveKeyword(category.id, keyword);
  } catch (failure) {
    // This endpoint's 409 means the keyword already exists in this category.
    if (!(failure instanceof ApiError) || failure.status !== 409) throw failure;
  }
}
