#!/usr/bin/env node

/**
 * Security Configuration Test Script
 * Tests that the updated security configuration doesn't block legitimate traffic
 */

const http = require('http');
const https = require('https');

const TEST_URL = process.env.TEST_URL || 'http://localhost:5000';
const isHttps = TEST_URL.startsWith('https');
const client = isHttps ? https : http;

console.log('🔍 Testing Security Configuration...');
console.log(`Testing against: ${TEST_URL}\n`);

const tests = [
  {
    name: 'Normal GET request',
    path: '/',
    method: 'GET',
    headers: {},
    expectStatus: 200
  },
  {
    name: 'Health check endpoint',
    path: '/api/health',
    method: 'GET',
    headers: {},
    expectStatus: [200, 404] // May not exist but shouldn't be blocked
  },
  {
    name: 'API endpoint with normal data',
    path: '/api/analyze',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ url: 'https://example.com' }),
    expectStatus: [200, 400, 401, 404] // Any non-403 status
  },
  {
    name: 'Request with user agent (Chrome)',
    path: '/',
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    },
    expectStatus: 200
  },
  {
    name: 'Request with monitoring bot UA',
    path: '/',
    method: 'GET',
    headers: {
      'User-Agent': 'UptimeRobot/2.0'
    },
    expectStatus: 200
  },
  {
    name: 'Multiple rapid requests (rate limit test)',
    path: '/',
    method: 'GET',
    headers: {},
    repeat: 5,
    expectStatus: 200
  }
];

async function makeRequest(test) {
  return new Promise((resolve, reject) => {
    const url = new URL(TEST_URL);
    
    const options = {
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: test.path,
      method: test.method,
      headers: test.headers || {}
    };
    
    if (test.body) {
      options.headers['Content-Length'] = Buffer.byteLength(test.body);
    }
    
    const req = client.request(options, (res) => {
      let data = '';
      
      res.on('data', chunk => {
        data += chunk;
      });
      
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          data: data
        });
      });
    });
    
    req.on('error', (e) => {
      reject(e);
    });
    
    if (test.body) {
      req.write(test.body);
    }
    
    req.end();
  });
}

async function runTests() {
  let passed = 0;
  let failed = 0;
  
  for (const test of tests) {
    const iterations = test.repeat || 1;
    
    for (let i = 0; i < iterations; i++) {
      try {
        const result = await makeRequest(test);
        
        const expectedStatuses = Array.isArray(test.expectStatus) 
          ? test.expectStatus 
          : [test.expectStatus];
        
        const success = expectedStatuses.includes(result.status);
        
        if (success) {
          console.log(`✅ ${test.name}${iterations > 1 ? ` (${i+1}/${iterations})` : ''}: Status ${result.status}`);
          passed++;
        } else {
          console.log(`❌ ${test.name}${iterations > 1 ? ` (${i+1}/${iterations})` : ''}: Got ${result.status}, expected ${expectedStatuses.join(' or ')}`);
          
          // Check if it's a security block
          if (result.status === 403) {
            console.log('   ⚠️  Request was blocked by security (403 Forbidden)');
            if (result.data) {
              try {
                const parsed = JSON.parse(result.data);
                console.log(`   Reason: ${parsed.message || parsed.reason || 'Unknown'}`);
              } catch (e) {
                console.log(`   Response: ${result.data.substring(0, 100)}`);
              }
            }
          }
          
          failed++;
        }
        
        // Small delay between requests
        if (i < iterations - 1) {
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      } catch (error) {
        console.log(`❌ ${test.name}: ${error.message}`);
        failed++;
      }
    }
  }
  
  console.log('\n📊 Test Results:');
  console.log(`   Passed: ${passed}`);
  console.log(`   Failed: ${failed}`);
  
  if (failed === 0) {
    console.log('\n✨ All tests passed! Security is not blocking legitimate traffic.');
  } else {
    console.log('\n⚠️  Some tests failed. Review security configuration.');
  }
  
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(console.error);