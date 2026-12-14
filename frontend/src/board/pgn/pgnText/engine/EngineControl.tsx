import { createContext } from 'react';

/**
 * When the page controls the engine, EngineSection renders only while the engine is on. The switch
 * calls the page's setter. Without a provider, EngineSection manages its own switch.
 */
export interface EngineControl {
    enabled: boolean;
    setEnabled: (enabled: boolean) => void;
}

export const EngineControlContext = createContext<EngineControl | undefined>(undefined);
