// electron/ipc/recipes.js — recipe/BOM management + isolated consumption.
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { RecipeService } = require('../../services/stock/RecipeService');

function registerRecipeHandlers() {
  ipcMain.handle('recipes:getForMenuItem', (_, menuItemId) => {
    const db = getDb();
    try {
      return new RecipeService(db).getRecipeForMenuItem(menuItemId) || { has_recipe: false };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:upsert', (_, menuItemId, data) => {
    const db = getDb();
    try {
      const recipe = new RecipeService(db).upsertRecipe(menuItemId, data || {});
      saveDb();
      return { success: true, recipe };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:setExempt', (_, menuItemId, exempt) => {
    const db = getDb();
    try {
      const r = new RecipeService(db).setRecipeExempt(menuItemId, !!exempt);
      saveDb();
      return r;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:delete', (_, recipeId) => {
    const db = getDb();
    try {
      const r = new RecipeService(db).deleteRecipe(recipeId);
      saveDb();
      return r;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:theoretical', (_, menuItemId, servings) => {
    const db = getDb();
    try {
      return new RecipeService(db).theoreticalConsumption(menuItemId, servings || 1);
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:availability', (_, menuItemId, servings) => {
    const db = getDb();
    try {
      return new RecipeService(db).checkAvailability(menuItemId, servings || 1);
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:preparable', (_, menuItemId) => {
    const db = getDb();
    try {
      return { preparable: new RecipeService(db).preparableQuantity(menuItemId) };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:listAll', (_, scope) => {
    const db = getDb();
    try {
      return { success: true, items: new RecipeService(db).listAll(scope) };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('recipes:cost', (_, menuItemId) => {
    const db = getDb();
    try {
      return new RecipeService(db).recipeCost(menuItemId) || { cost: 0, incomplete: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Isolated consumption trigger — NOT wired to KOT. Called explicitly
  // (e.g. from billing when the client enables recipe deduction).
  ipcMain.handle('recipes:consume', (_, menuItemId, servings, opts) => {
    const db = getDb();
    try {
      const r = new RecipeService(db).consumeForMenuItem(menuItemId, servings || 1, opts || {});
      saveDb();
      return r;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerRecipeHandlers };
