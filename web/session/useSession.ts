import { useCallback, useEffect, useReducer, useState } from "react";
import { SessionController } from "./controller";
import {
  INITIAL_STATE,
  sessionReducer,
  type SessionState,
  type View,
} from "./state";

/** The page's state and everything that changes it. */
export interface Session {
  state: SessionState;
  /** Changes the given parts of the view and keeps the others. */
  setView: (view: Partial<View>) => void;
  dismissResults: () => void;
  /** The actions that go through the server. Stable, like the two above. */
  controller: SessionController;
}

/**
 * Connects the page to the server for as long as the component is mounted.
 * @returns The current state and its controls.
 */
export function useSession(): Session {
  const [state, dispatch] = useReducer(sessionReducer, INITIAL_STATE);
  const [controller] = useState(() => new SessionController(dispatch));
  useEffect(() => controller.open(), [controller]);
  const setView = useCallback((view: Partial<View>) => {
    dispatch({ type: "view-changed", view });
  }, []);
  const dismissResults = useCallback(() => {
    dispatch({ type: "results-dismissed" });
  }, []);
  return { state, setView, dismissResults, controller };
}
