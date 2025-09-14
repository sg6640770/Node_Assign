# Google Sheets API Integration

A Node.js application that integrates with Google Sheets and Google Drive APIs to upload CSV files and manage spreadsheet data.

## Features

- OAuth 2.0 authentication with Google APIs
- Upload CSV files to Google Drive
- Convert CSV data to Google Sheets
- Read and retrieve sheet data via REST endpoints
- Clean error handling and logging

## Prerequisites

- Node.js (v14 or higher)
- Google Cloud Platform account
- Google Cloud Project with APIs enabled

## Setup Instructions

### 1. Google Cloud Platform Setup

1. Go to the [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project or select an existing one
3. Enable the following APIs:
   - Google Sheets API
   - Google Drive API

4. Create OAuth 2.0 credentials:
   - Go to "APIs & Services" > "Credentials"
   - Click "Create Credentials" > "OAuth 2.0 Client IDs"
   - Choose "Web application"
   - Add authorized redirect URI: `http://localhost:3000/oauth2callback`
   - Download the credentials JSON file

### 2. Project Setup

1. Clone or download this repository
2. Install dependencies:
   ```bash
   npm install
   ```

3. Copy the environment variables template:
   ```bash
   cp .env.example .env
   ```

4. Fill in your Google OAuth credentials in `.env`:
   - `CLIENT_ID`: From your Google Cloud credentials
   - `CLIENT_SECRET`: From your Google Cloud credentials
   - `REDIRECT_URI`: Should be `http://localhost:3000/oauth2callback`

### 3. Create Sample Data

The application expects a CSV file at `./data/sample.csv`. A sample file is included, or you can create your own with the following structure:

```csv
Name,Age,City
John Doe,25,New York
Jane Smith,30,Los Angeles
Bob Johnson,35,Chicago
```

## Running the Application

1. Start the server:
   ```bash
   npm start
   ```

2. The server will start on `http://localhost:3000`

## API Endpoints

### Authentication
- **GET `/auth`** - Initiates OAuth flow (redirects to Google)
- **GET `/oauth2callback`** - OAuth callback handler (used by Google)

### CSV Operations
- **POST `/upload-csv`** - Uploads the sample CSV to Drive and creates a Google Sheet
  - Returns: `{ success: true, driveFileId: "...", spreadsheetId: "..." }`

### Sheet Operations
- **GET `/sheet/:spreadsheetId`** - Retrieves data from a specific Google Sheet
  - Returns: `{ values: [[...], [...], ...] }`

## Usage Flow

1. **Authenticate**: Visit `http://localhost:3000/auth` to authenticate with Google
2. **Upload CSV**: Make a POST request to `/upload-csv` to process the sample CSV
3. **Read Data**: Use the returned `spreadsheetId` to fetch data via `/sheet/:spreadsheetId`

### Example with curl

```bash
# 1. Authenticate (do this in browser)
# Visit: http://localhost:3000/auth

# 2. Upload CSV
curl -X POST http://localhost:3000/upload-csv

# 3. Read sheet data (replace SPREADSHEET_ID with actual ID from step 2)
curl http://localhost:3000/sheet/SPREADSHEET_ID
```

## Project Structure

```
├── index.js           # Main Express server
├── oauth.js           # OAuth authentication utilities
├── package.json       # Dependencies and scripts
├── .env               # Environment variables (not in repo)
├── .env.example       # Environment variables template
├── data/
│   └── sample.csv     # Sample CSV file for upload
├── token.json         # OAuth tokens (created after auth)
└── README.md          # This file
```

## Error Handling

The application includes comprehensive error handling for:
- Missing authentication tokens
- Google API errors
- File system errors
- Invalid spreadsheet IDs

All errors are logged to the console and returned as JSON responses with appropriate HTTP status codes.

## Security Notes

- Never commit `.env` or `token.json` to version control
- The `token.json` file contains sensitive refresh tokens
- Consider implementing token encryption for production use
- Validate and sanitize all user inputs

## Troubleshooting

### Common Issues

1. **"Not authenticated" error**: Visit `/auth` endpoint first
2. **"File not found" error**: Ensure `./data/sample.csv` exists
3. **OAuth errors**: Check your Google Cloud credentials and redirect URI
4. **API not enabled**: Ensure Google Sheets and Drive APIs are enabled in Google Cloud Console

### Debug Logs

The application logs detailed error information to the console. Check the server logs for specific error messages and stack traces.

## Dependencies

- `express` - Web framework
- `googleapis` - Google APIs client library
- `dotenv` - Environment variable loader
- `multer` - File upload middleware (for future enhancements)

## License

MIT License - feel free to use this code for learning and development purposes.