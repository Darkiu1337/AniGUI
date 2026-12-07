/**
 * Client-side shared state — imported by all frontend modules.
 * Direct mutation of properties is allowed (no proxy/reactive wrapper needed).
 */
export const state = {
    // Navigation
    currentPath: '/',
    selectedItems: [],       // Array of { path, type, size }
    currentDisplayItems: [], // Items visible in explorer (flat representation)
    pathHistory: [],
    historyIndex: -1,
    isNavigatingHistory: false,

    // Catalog mode
    catalogModeEnabled: false,
    allCatalogAnimes: [],
    searchResultsAnimes: [],
    activeCatalogAnime: null,

    // Catalog filters
    currentCatalogLetter: '',
    currentCatalogGenre: '',
    currentCatalogYear: '',
    currentCatalogSeason: '',
    currentCatalogType: '',
    currentCatalogStatus: '',
    currentCatalogTheme: '',
    currentCatalogDemographic: '',
    currentCatalogSortBy: 'name',
    currentCatalogSortOrder: 'asc',
    catalogRenderLimit: 60,
    catalogScrollPosition: 0,
    catalogSavedRenderLimit: 60,

    // UI preferences
    currentViewMode: 'list',    // 'list' or 'grid'
    userFavorites: [],          // Array of { path, label }

    // Transfers
    isQueuePausedLocal: true,
    activeTransfers: {},        // Mirrors server allTransfers for quick access

    // Auth
    clientMode: 'anitsu',
    isCatalogReadyLocal: true,

    // Misc
    folderPlayableCache: {},
    activeUploadsCount: 0,
    frontendUploadQueue: [],
};
