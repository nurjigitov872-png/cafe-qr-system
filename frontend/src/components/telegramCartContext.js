import { createContext, useContext } from "react";

export const TelegramCartContext = createContext(null);
export const useTelegramCart = () => useContext(TelegramCartContext);
