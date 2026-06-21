#!/bin/bash
curl -c cookies.txt -s -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "email=superadmin@kiraylink.test" \
  -d "password=KirayLink@2025" > /dev/null

curl -s -b cookies.txt http://localhost:3000/dashboard | grep "Welcome back"
