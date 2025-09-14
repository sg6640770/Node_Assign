const { google } = require('googleapis');
const fs = require('fs');
const path = require('path');

const TOKEN_PATH = './token.json';

/**
 * Creates and configures OAuth2 client
 * @returns {google.auth.OAuth2} Configured OAuth2 client
 */
function createOAuthClient() {
  // Validate required environment variables
  const requiredVars = ['CLIENT_ID', 'CLIENT_SECRET', 'REDIRECT_URI'];
  for (const varName of requiredVars) {
    if (!process.env[varName]) {
      throw new Error(`Missing required environment variable: ${varName}`);
    }
  }

  const oauth2Client = new google.auth.OAuth2(
    process.env.CLIENT_ID,
    process.env.CLIENT_SECRET,
    process.env.REDIRECT_URI
  );

  // Load existing tokens if available
  loadStoredTokens(oauth2Client);
  
  return oauth2Client;
}

/**
 * Loads stored tokens from file system
 * @param {google.auth.OAuth2} oauth2Client OAuth client to configure
 */
function loadStoredTokens(oauth2Client) {
  try {
    if (fs.existsSync(TOKEN_PATH)) {
      const tokenData = fs.readFileSync(TOKEN_PATH, 'utf8');
      const tokens = JSON.parse(tokenData);
      
      // Validate token structure
      if (tokens.access_token || tokens.refresh_token) {
        oauth2Client.setCredentials(tokens);
        console.log('✅ Stored tokens loaded successfully');
        
        // Check if token is expired
        if (tokens.expiry_date && tokens.expiry_date < Date.now()) {
          console.log('⚠️  Access token expired, will refresh on next request');
        }
      } else {
        console.warn('⚠️  Invalid token structure in stored file');
        // Remove invalid token file
        fs.unlinkSync(TOKEN_PATH);
      }
    }
  } catch (error) {
    console.error('❌ Error loading stored tokens:', error.message);
    // Remove corrupted token file
    if (fs.existsSync(TOKEN_PATH)) {
      try {
        fs.unlinkSync(TOKEN_PATH);
        console.log('🗑️  Removed corrupted token file');
      } catch (unlinkError) {
        console.error('Failed to remove corrupted token file:', unlinkError.message);
      }
    }
  }
}

/**
 * Generates OAuth authorization URL
 * @param {google.auth.OAuth2} oauth2Client OAuth client
 * @param {string[]} scopes Required OAuth scopes
 * @returns {string} Authorization URL
 */
function getAuthUrl(oauth2Client, scopes) {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new Error('Scopes must be a non-empty array');
  }

  return oauth2Client.generateAuthUrl({
    access_type: 'offline', // Important for getting refresh_token
    prompt: 'consent', // Force consent to ensure refresh_token
    scope: scopes,
    include_granted_scopes: true // Include previously granted scopes
  });
}

/**
 * Saves tokens to file system
 * @param {Object} tokens Token object from OAuth flow
 */
function saveTokens(tokens) {
  try {
    // Ensure directory exists
    const tokenDir = path.dirname(TOKEN_PATH);
    if (!fs.existsSync(tokenDir)) {
      fs.mkdirSync(tokenDir, { recursive: true });
    }

    // Add timestamp for tracking
    const tokenWithMetadata = {
      ...tokens,
      created_at: Date.now(),
      updated_at: Date.now()
    };

    fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokenWithMetadata, null, 2));
    console.log('💾 Tokens saved successfully');
  } catch (error) {
    console.error('❌ Error saving tokens:', error.message);
    throw new Error('Failed to save authentication tokens');
  }
}

/**
 * Refreshes access token if needed
 * @param {google.auth.OAuth2} oauth2Client OAuth client
 * @returns {Promise<boolean>} True if token was refreshed
 */
async function refreshTokenIfNeeded(oauth2Client) {
  try {
    const credentials = oauth2Client.credentials;
    
    if (!credentials) {
      throw new Error('No credentials found');
    }

    // Check if token is expired or will expire in next 5 minutes
    const expirationBuffer = 5 * 60 * 1000; // 5 minutes in milliseconds
    const isExpired = credentials.expiry_date && 
                     credentials.expiry_date < (Date.now() + expirationBuffer);

    if (isExpired && credentials.refresh_token) {
      console.log('🔄 Refreshing access token...');
      
      const { credentials: newCredentials } = await oauth2Client.refreshAccessToken();
      oauth2Client.setCredentials(newCredentials);
      
      // Update stored tokens
      const updatedTokens = {
        ...credentials,
        ...newCredentials,
        updated_at: Date.now()
      };
      
      saveTokens(updatedTokens);
      console.log('✅ Access token refreshed successfully');
      return true;
    }

    return false;
  } catch (error) {
    console.error('❌ Error refreshing token:', error.message);
    
    // If refresh fails, the user needs to re-authenticate
    if (error.message.includes('invalid_grant') || error.message.includes('refresh_token')) {
      console.log('🔑 Refresh token invalid, re-authentication required');
      clearStoredTokens();
      throw new Error('Re-authentication required. Please visit /auth');
    }
    
    throw error;
  }
}

/**
 * Clears stored tokens
 */
function clearStoredTokens() {
  try {
    if (fs.existsSync(TOKEN_PATH)) {
      fs.unlinkSync(TOKEN_PATH);
      console.log('🗑️  Stored tokens cleared');
    }
  } catch (error) {
    console.error('❌ Error clearing tokens:', error.message);
  }
}

/**
 * Checks if user is currently authenticated
 * @param {google.auth.OAuth2} oauth2Client OAuth client
 * @returns {boolean} True if authenticated
 */
function isAuthenticated(oauth2Client) {
  const credentials = oauth2Client.credentials;
  return !!(credentials && (credentials.access_token || credentials.refresh_token));
}

/**
 * Gets token information for debugging
 * @param {google.auth.OAuth2} oauth2Client OAuth client
 * @returns {Object} Token information
 */
function getTokenInfo(oauth2Client) {
  const credentials = oauth2Client.credentials;
  
  if (!credentials) {
    return { authenticated: false };
  }

  const now = Date.now();
  const isExpired = credentials.expiry_date && credentials.expiry_date < now;
  const expiresIn = credentials.expiry_date ? Math.max(0, credentials.expiry_date - now) : null;

  return {
    authenticated: true,
    hasAccessToken: !!credentials.access_token,
    hasRefreshToken: !!credentials.refresh_token,
    isExpired,
    expiresIn: expiresIn ? Math.floor(expiresIn / 1000) : null, // seconds
    scopes: credentials.scope ? credentials.scope.split(' ') : []
  };
}

module.exports = {
  createOAuthClient,
  getAuthUrl,
  saveTokens,
  refreshTokenIfNeeded,
  clearStoredTokens,
  isAuthenticated,
  getTokenInfo,
  TOKEN_PATH
};