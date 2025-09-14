require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { google } = require('googleapis');
const { createOAuthClient, getAuthUrl, TOKEN_PATH, refreshTokenIfNeeded } = require('./oauth');

const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3000;

const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/spreadsheets'
];

// Configure multer for file uploads
const upload = multer({
  dest: 'uploads/',
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) {
      cb(null, true);
    } else {
      cb(new Error('Only CSV files are allowed'), false);
    }
  },
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB limit
});

const oauth2Client = createOAuthClient();

// Middleware to check authentication
const requireAuth = async (req, res, next) => {
  try {
    if (!oauth2Client.credentials || !oauth2Client.credentials.access_token) {
      return res.status(401).json({
        success: false,
        error: 'Not authenticated. Visit /auth first.',
        authUrl: `http://localhost:${PORT}/auth`
      });
    }
    
    // Check if token needs refresh
    await refreshTokenIfNeeded(oauth2Client);
    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    return res.status(401).json({
      success: false,
      error: 'Authentication failed. Please re-authenticate.',
      authUrl: `http://localhost:${PORT}/auth`
    });
  }
};

// Health check endpoint
app.get('/', (req, res) => {
  const isAuthenticated = oauth2Client.credentials && oauth2Client.credentials.access_token;
  res.json({
    status: 'Google Sheets API Integration Server',
    authenticated: isAuthenticated,
    endpoints: {
      auth: '/auth',
      uploadCsv: '/upload-csv',
      uploadFile: '/upload-file',
      getSheet: '/sheet/:spreadsheetId',
      listSheets: '/sheets'
    }
  });
});

// OAuth routes
app.get('/auth', (req, res) => {
  try {
    const url = getAuthUrl(oauth2Client, SCOPES);
    console.log('Redirecting to OAuth URL');
    res.redirect(url);
  } catch (error) {
    console.error('OAuth initiation error:', error);
    res.status(500).json({ success: false, error: 'Failed to initiate authentication' });
  }
});

app.get('/oauth2callback', async (req, res) => {
  const code = req.query.code;
  const error = req.query.error;
  
  if (error) {
    console.error('OAuth error:', error);
    return res.status(400).send(`Authentication error: ${error}`);
  }
  
  if (!code) {
    return res.status(400).send('No authorization code provided.');
  }
  
  try {
    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials(tokens);
    
    // Ensure directory exists
    const tokenDir = path.dirname(TOKEN_PATH);
    if (!fs.existsSync(tokenDir)) {
      fs.mkdirSync(tokenDir, { recursive: true });
    }
    
    fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));
    console.log('Authentication successful, tokens saved');
    
    res.send(`
      <h2>Authentication Successful!</h2>
      <p>You can now use the API endpoints:</p>
      <ul>
        <li><a href="/upload-csv">POST /upload-csv</a> - Upload sample CSV</li>
        <li><a href="/sheets">GET /sheets</a> - List your spreadsheets</li>
      </ul>
      <p><a href="/">Back to home</a></p>
    `);
  } catch (err) {
    console.error('Error exchanging authorization code:', err);
    res.status(500).send('Authentication failed. Please try again.');
  }
});

// CSV upload endpoint (using sample file)
app.post('/upload-csv', requireAuth, async (req, res) => {
  const filePath = path.join(__dirname, 'data', 'sample.csv');
  
  try {
    // Check if sample file exists
    if (!fs.existsSync(filePath)) {
      return res.status(400).json({
        success: false,
        error: 'Sample CSV file not found at data/sample.csv'
      });
    }

    console.log('Starting CSV upload process...');
    
    // 1) Upload CSV to Drive
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `sample-${timestamp}.csv`;
    
    const media = {
      mimeType: 'text/csv',
      body: fs.createReadStream(filePath),
    };
    
    const fileMetadata = { 
      name: fileName,
      parents: [] // You can specify a folder ID here if needed
    };
    
    console.log('Uploading to Google Drive...');
    const driveResponse = await drive.files.create({
      resource: fileMetadata,
      media,
      fields: 'id, name, webViewLink'
    });

    const driveFileId = driveResponse.data.id;
    console.log('Drive upload successful:', driveFileId);

    // 2) Parse CSV with better error handling
    const csvContent = fs.readFileSync(filePath, 'utf8').trim();
    if (!csvContent) {
      throw new Error('CSV file is empty');
    }
    
    const rows = csvContent.split(/\r?\n/).map(line => {
      // Handle CSV parsing with quoted fields
      const result = [];
      let current = '';
      let inQuotes = false;
      
      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
          inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
          result.push(current.trim());
          current = '';
        } else {
          current += char;
        }
      }
      result.push(current.trim());
      return result;
    }).filter(row => row.some(cell => cell.length > 0)); // Remove empty rows

    if (rows.length === 0) {
      throw new Error('No valid data found in CSV');
    }

    // 3) Create and populate Google Sheet
    console.log('Creating Google Sheet...');
    const sheets = google.sheets({ version: 'v4', auth: oauth2Client });
    const sheetTitle = `Imported CSV - ${new Date().toLocaleString()}`;
    
    const createRes = await sheets.spreadsheets.create({
      resource: { 
        properties: { title: sheetTitle },
        sheets: [{
          properties: {
            title: 'Data',
            gridProperties: {
              rowCount: rows.length + 10,
              columnCount: Math.max(...rows.map(row => row.length)) + 5
            }
          }
        }]
      }
    });
    
    const spreadsheetId = createRes.data.spreadsheetId;
    const sheetId = createRes.data.sheets[0].properties.sheetId; // Get the actual sheet ID
    console.log('Sheet created:', spreadsheetId, 'Sheet ID:', sheetId);

    // 4) Populate the sheet
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: 'Data!A1',
      valueInputOption: 'RAW',
      requestBody: { values: rows }
    });

    // 5) Format the header row
    if (rows.length > 0) {
      try {
        await sheets.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: {
            requests: [{
              repeatCell: {
                range: {
                  sheetId: sheetId, // Use the actual sheet ID
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: rows[0].length
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.9, green: 0.9, blue: 0.9 },
                    textFormat: { bold: true }
                  }
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat)'
              }
            }]
          }
        });
        console.log('Header formatting applied successfully');
      } catch (formatError) {
        console.warn('Warning: Could not format header row:', formatError.message);
        // Continue without formatting rather than failing the entire operation
      }
    }

    console.log('CSV processing completed successfully');

    res.json({
      success: true,
      message: 'CSV uploaded and processed successfully',
      data: {
        driveFileId,
        driveFileName: fileName,
        driveUrl: driveResponse.data.webViewLink,
        spreadsheetId,
        spreadsheetTitle: sheetTitle,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}`,
        rowsProcessed: rows.length,
        columnsDetected: rows[0]?.length || 0
      }
    });

  } catch (err) {
    console.error('CSV upload error:', err);
    res.status(500).json({
      success: false,
      error: err.message,
      details: process.env.NODE_ENV === 'development' ? err.stack : undefined
    });
  }
});

// File upload endpoint (for user-provided files)
app.post('/upload-file', requireAuth, upload.single('csvFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: 'No CSV file provided. Please upload a CSV file.'
      });
    }

    const filePath = req.file.path;
    console.log('Processing uploaded file:', req.file.originalname);

    // Process the uploaded file (similar logic to upload-csv)
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `uploaded-${timestamp}-${req.file.originalname}`;

    const media = {
      mimeType: 'text/csv',
      body: fs.createReadStream(filePath),
    };

    const driveResponse = await drive.files.create({
      resource: { name: fileName },
      media,
      fields: 'id, name, webViewLink'
    });

    // Clean up uploaded file
    fs.unlinkSync(filePath);

    res.json({
      success: true,
      message: 'File uploaded successfully',
      data: {
        driveFileId: driveResponse.data.id,
        driveFileName: fileName,
        originalName: req.file.originalname
      }
    });

  } catch (err) {
    // Clean up file on error
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    console.error('File upload error:', err);
    res.status(500).json({
      success: false,
      error: err.message
    });
  }
});

// Get sheet data
app.get('/sheet/:spreadsheetId', requireAuth, async (req, res) => {
  try {
    const { spreadsheetId } = req.params;
    const { range = 'A1:Z1000', sheet = 'Data' } = req.query;

    console.log(`Fetching data from sheet: ${spreadsheetId}`);
    
    const sheets = google.sheets({ version: 'v4', auth: oauth2Client });
    
    // Get spreadsheet metadata first
    const spreadsheetInfo = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: 'properties,sheets.properties'
    });

    // Try to read from specified sheet, fallback to first sheet
    let sheetName = sheet;
    const availableSheets = spreadsheetInfo.data.sheets.map(s => s.properties.title);
    
    if (!availableSheets.includes(sheetName)) {
      sheetName = availableSheets[0] || 'Sheet1';
      console.log(`Sheet '${sheet}' not found, using '${sheetName}'`);
    }

    const result = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${sheetName}!${range}`
    });

    const values = result.data.values || [];
    
    res.json({
      success: true,
      data: {
        spreadsheetTitle: spreadsheetInfo.data.properties.title,
        sheetName,
        availableSheets,
        rowCount: values.length,
        columnCount: values[0]?.length || 0,
        values,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}`
      }
    });

  } catch (err) {
    console.error('Sheet fetch error:', err);
    
    if (err.code === 404) {
      res.status(404).json({
        success: false,
        error: 'Spreadsheet not found or access denied'
      });
    } else {
      res.status(500).json({
        success: false,
        error: err.message
      });
    }
  }
});

// List user's spreadsheets
app.get('/sheets', requireAuth, async (req, res) => {
  try {
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    
    const response = await drive.files.list({
      q: "mimeType='application/vnd.google-apps.spreadsheet'",
      fields: 'files(id, name, createdTime, modifiedTime, webViewLink)',
      orderBy: 'modifiedTime desc',
      pageSize: 20
    });

    res.json({
      success: true,
      data: {
        sheets: response.data.files,
        count: response.data.files.length
      }
    });

  } catch (err) {
    console.error('Sheets list error:', err);
    res.status(500).json({
      success: false,
      error: err.message
    });
  }
});

// Error handling middleware
app.use((error, req, res, next) => {
  console.error('Unhandled error:', error);
  res.status(500).json({
    success: false,
    error: 'Internal server error',
    details: process.env.NODE_ENV === 'development' ? error.message : undefined
  });
});

// Handle 404s
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: 'Endpoint not found',
    availableEndpoints: ['/', '/auth', '/upload-csv', '/upload-file', '/sheet/:id', '/sheets']
  });
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('Shutting down gracefully...');
  process.exit(0);
});

app.listen(PORT, () => {
  console.log(`🚀 Server listening at http://localhost:${PORT}`);
  console.log(`📊 Google Sheets API Integration Ready`);
  console.log(`🔐 Authenticate at: http://localhost:${PORT}/auth`);
  console.log(`📝 API Documentation at: http://localhost:${PORT}/`);
  
  // Check if sample CSV exists
  const samplePath = path.join(__dirname, 'data', 'sample.csv');
  if (!fs.existsSync(samplePath)) {
    console.warn('⚠️  Warning: sample.csv not found at data/sample.csv');
  }
});