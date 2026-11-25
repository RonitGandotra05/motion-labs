import type { EditorElement, Track, Marker } from '../types';

// State snapshot for undo/redo
export interface HistoryState {
    elements: EditorElement[];
    tracks: Track[];
    markers: Marker[];
    aspectRatio?: string;
}

const MAX_HISTORY_SIZE = 50;

class HistoryManager {
    private undoStack: HistoryState[] = [];
    private redoStack: HistoryState[] = [];
    private lastSavedState: HistoryState | undefined;

    // Save current state to history (call before making changes)
    push(state: HistoryState): void {
        const last = this.lastSavedState;
        if (last?.elements === state.elements && last.tracks === state.tracks &&
            last.markers === state.markers && last.aspectRatio === state.aspectRatio) return;

        // Editor state is immutable. Sharing unchanged clips and tracks keeps
        // undo memory proportional to the number of edits.
        this.undoStack.push(state);
        this.redoStack = []; // Clear redo stack on new action
        this.lastSavedState = state;

        // Limit stack size
        if (this.undoStack.length > MAX_HISTORY_SIZE) {
            this.undoStack.shift();
        }
    }

    // Undo: returns previous state
    undo(currentState: HistoryState): HistoryState | null {
        if (this.undoStack.length === 0) return null;

        const previousState = this.undoStack.pop()!;
        this.redoStack.push(currentState);
        this.lastSavedState = undefined; // The next edit must save this restored state and clear the redo branch.

        return previousState;
    }

    // Redo: returns next state
    redo(currentState: HistoryState): HistoryState | null {
        if (this.redoStack.length === 0) return null;

        const nextState = this.redoStack.pop()!;
        this.undoStack.push(currentState);
        this.lastSavedState = undefined;

        return nextState;
    }

    canUndo(): boolean {
        return this.undoStack.length > 0;
    }

    canRedo(): boolean {
        return this.redoStack.length > 0;
    }

    forgetAsset(id: string): void {
        const usesAsset = (state: HistoryState) => state.elements.some(clip => clip.assetId === id);
        this.undoStack = this.undoStack.filter(state => !usesAsset(state));
        this.redoStack = this.redoStack.filter(state => !usesAsset(state));
        this.lastSavedState = undefined;
    }

    clear(): void {
        this.undoStack = [];
        this.redoStack = [];
        this.lastSavedState = undefined;
    }
}

// Singleton instance
export const historyManager = new HistoryManager();
