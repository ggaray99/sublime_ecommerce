import { cache } from "react";
import { getSessionUser } from "../auth/server.ts";
import { getSql } from "../db/client.ts";
import { accountsAvailable } from "../customers/session.ts";
import { createCategoryRepository } from "./categories-repository.ts";
import { createApiKeyRepository } from "../api/keys.ts";
import { createImageRepository } from "./images-repository.ts";
import { createVariantRepository } from "./variants-repository.ts";
import { createProductExtrasRepository } from "./product-extras.ts";
import { createAdminRepository, type Admin, type AdminRepository } from "./repository.ts";
import { createDesignRepository } from "../designs/repository.ts";
import { createProductMetaRepository } from "../catalog/product-meta.ts";
import { createSupportRepository } from "../designs/supports.ts";
import { createThemeAdminRepository } from "../designs/themes-admin.ts";
import { createNamingRepository } from "../naming/repository.ts";
import { createMockupTemplateRepository } from "../mockups/templates-repository.ts";

/** The admin panel lives wherever customer accounts do (staging/previews today). */
export const adminAvailable = accountsAvailable;

export function getAdminRepository(): AdminRepository {
  return createAdminRepository(getSql());
}

export const getCategoryRepository = () => createCategoryRepository(getSql());
export const getImageRepository = () => createImageRepository(getSql());
export const getApiKeyRepository = () => createApiKeyRepository(getSql());
export const getVariantRepository = () => createVariantRepository(getSql());
export const getProductExtrasRepository = () => createProductExtrasRepository(getSql());
export const getDesignRepository = () => createDesignRepository(getSql());
export const getProductMetaRepository = () => createProductMetaRepository(getSql());
export const getSupportRepository = () => createSupportRepository(getSql());
export const getThemeAdminRepository = () => createThemeAdminRepository(getSql());
export const getNamingRepository = () => createNamingRepository(getSql());
export const getMockupTemplateRepository = () => createMockupTemplateRepository(getSql());

/**
 * The only authorization check for /admin: a signed-in user is an admin when
 * their account id is in admin_users. Returns null otherwise.
 */
export const getCurrentAdmin = cache(async function getCurrentAdmin(): Promise<Admin | null> {
  if (!adminAvailable()) return null;
  const user = await getSessionUser();
  if (!user) return null;
  return getAdminRepository().findAdmin(user.id);
});
