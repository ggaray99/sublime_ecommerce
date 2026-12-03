import { getSql } from "../db/client.ts";
import { createMarketingRepository, type MarketingRepository } from "./repository.ts";

export const getMarketingRepository = (): MarketingRepository => createMarketingRepository(getSql());
