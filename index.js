const express = require("express");
const multer = require("multer");
const cors = require("cors");
require("dotenv").config();

const cloudinary = require("cloudinary").v2;
const { CloudinaryStorage } = require("multer-storage-cloudinary");

const { MongoClient, ServerApiVersion } = require("mongodb");
const ObjectId = require("mongodb").ObjectId;

const app = express();

// Trust Vercel's proxy for secure headers
app.set('trust proxy', 1);

app.use(cors());
app.use(express.json());

const uri = process.env.MONGO_URI || `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.b5qeanx.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

let cachedClient = null;

async function connectDB() {
  if (cachedClient) return cachedClient;
  await client.connect();
  cachedClient = client;
  return cachedClient;
}

// --- CLOUDINARY CONFIGURATION ---
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Multer Storage for Cloudinary setup
const createCloudinaryStorage = (folderName) => {
  return new CloudinaryStorage({
    cloudinary: cloudinary,
    params: {
      folder: folderName,
      allowed_formats: ["jpg", "png", "jpeg", "webp"],
    },
  });
};

const doctorsUpload = multer({ storage: createCloudinaryStorage("Doctorimage") });
const HealthPackageUpload = multer({ storage: createCloudinaryStorage("HealthPackageImage") });
const upload = multer({ storage: createCloudinaryStorage("department") });
const ReviewUpload = multer({ storage: createCloudinaryStorage("ReviewerImage") });

// --- API ROUTES ---

// app.get("/all-doctors", async (req, res) => {
//   try {
//     const dbClient = await connectDB();
//     const doctors = await dbClient.db("trishal_medical_center").collection("doctors").find({}).toArray();
//     res.send(doctors);
//   } catch (error) {
//     res.status(500).send({ error: error.message });
//   }
// });

app.get("/all-doctors", async (req, res) => {
  try {
    const dbClient = await connectDB();

    const doctors = await dbClient
      .db("trishal_medical_center")
      .collection("doctors")
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    // Return all required doctor information
    const formattedDoctors = doctors.map((doctor) => ({
      _id: doctor._id,
      name: doctor.name || "",
      speciality: doctor.speciality || "",
      imageUrl: doctor.imageUrl || "",
      qualifications: doctor.qualifications || "",
      services: Array.isArray(doctor.services)
        ? doctor.services
        : [],
      rating: doctor.rating ?? null,
      experience: doctor.experience || "",
      patients: doctor.patients || "",
      createdAt: doctor.createdAt || null,
    }));

    res.status(200).send(formattedDoctors);

  } catch (error) {
    console.error("Get Doctors Error:", error);

    res.status(500).send({
      success: false,
      message: "Failed to fetch doctors",
      error: error.message,
    });
  }
});

const uploadDoctorImage = (req, res, next) => {
  doctorsUpload.single("file")(req, res, (err) => {
    if (err) {
      console.error("Doctor Image Upload Error:", err);
      return res.status(400).send({
        success: false,
        message: err.message || "Failed to upload doctor image.",
      });
    }
    next();
  });
};

app.post("/doctors", uploadDoctorImage, async (req, res) => {
  try {
    const dbClient = await connectDB();

    const {
      name,
      speciality,
      qualifications,
      services,
      rating,
      experience,
      patients,
    } = req.body;

    // 1. Validate required text fields
    if (!name?.trim() || !speciality?.trim() || !qualifications?.trim()) {
      return res.status(400).send({
        success: false,
        message: "Name, speciality, and qualifications are required.",
      });
    }

    // 2. Validate uploaded image URL
    const imageUrl =
      req.file?.path || req.file?.secure_url || req.file?.url || "";

    if (!imageUrl) {
      return res.status(400).send({
        success: false,
        message: "Doctor image is required.",
      });
    }

    // 3. Parse & sanitize specialty services
    let parsedServices = [];

    if (services !== undefined && services !== null && services !== "") {
      if (Array.isArray(services)) {
        parsedServices = services;
      } else if (typeof services === "string") {
        try {
          const decoded = JSON.parse(services);
          if (!Array.isArray(decoded)) {
            return res.status(400).send({
              success: false,
              message: "Services must be an array.",
            });
          }
          parsedServices = decoded;
        } catch {
          return res.status(400).send({
            success: false,
            message: "Invalid services format.",
          });
        }
      } else {
        return res.status(400).send({
          success: false,
          message: "Invalid services format.",
        });
      }
    }

    const cleanedServices = parsedServices
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean);

    // 4. Parse & validate rating
    let parsedRating = null;
    if (rating !== undefined && rating !== null && String(rating).trim() !== "") {
      const numRating = Number(rating);
      if (!Number.isFinite(numRating) || numRating < 0 || numRating > 5) {
        return res.status(400).send({
          success: false,
          message: "Rating must be a valid number between 0 and 5.",
        });
      }
      parsedRating = numRating;
    }

    // 5. Build complete doctor document
    const doctorInfo = {
      name: name.trim(),
      speciality: speciality.trim(),
      qualifications: qualifications.trim(),
      imageUrl,
      services: cleanedServices,
      rating: parsedRating,
      experience: typeof experience === "string" ? experience.trim() : "",
      patients: typeof patients === "string" ? patients.trim() : "",
      createdAt: new Date(),
    };

    // 6. Insert into MongoDB
    const result = await dbClient
      .db("trishal_medical_center")
      .collection("doctors")
      .insertOne(doctorInfo);

    return res.status(201).send({
      success: true,
      message: "Doctor saved successfully!",
      insertedId: result.insertedId,
      doctor: {
        _id: result.insertedId,
        ...doctorInfo,
      },
    });
  } catch (error) {
    console.error("Doctor Save Error:", error);
    return res.status(500).send({
      success: false,
      message: error.message || "Failed to save doctor.",
    });
  }
});


app.put("/update-doctors/:doctorId", uploadDoctorImage, async (req, res) => {
  try {
    const { doctorId } = req.params;

    if (!ObjectId.isValid(doctorId)) {
      return res.status(400).send({
        success: false,
        message: "Invalid doctor ID.",
      });
    }

    const dbClient = await connectDB();
    const doctorsCollection = dbClient
      .db("trishal_medical_center")
      .collection("doctors");

    const filter = { _id: new ObjectId(doctorId) };
    const existingDoctor = await doctorsCollection.findOne(filter);

    if (!existingDoctor) {
      return res.status(404).send({
        success: false,
        message: "Doctor not found.",
      });
    }

    const {
      name,
      speciality,
      qualifications,
      services,
      rating,
      experience,
      patients,
    } = req.body;

    // 1. Validate required text fields
    if (!name?.trim() || !speciality?.trim() || !qualifications?.trim()) {
      return res.status(400).send({
        success: false,
        message: "Name, speciality, and qualifications are required.",
      });
    }

    // 2. Parse & sanitize specialty services (supports JSON string or array)
    let parsedServices = [];

    if (services !== undefined && services !== null && services !== "") {
      if (Array.isArray(services)) {
        parsedServices = services;
      } else if (typeof services === "string") {
        try {
          const decoded = JSON.parse(services);
          if (!Array.isArray(decoded)) {
            return res.status(400).send({
              success: false,
              message: "Services must be an array.",
            });
          }
          parsedServices = decoded;
        } catch {
          return res.status(400).send({
            success: false,
            message: "Invalid services format.",
          });
        }
      } else {
        return res.status(400).send({
          success: false,
          message: "Invalid services format.",
        });
      }
    }

    const cleanedServices = parsedServices
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean);

    // 3. Parse & validate rating (empty string -> null)
    let parsedRating = null;
    if (rating !== undefined && rating !== null && String(rating).trim() !== "") {
      const numRating = Number(rating);
      if (!Number.isFinite(numRating) || numRating < 0 || numRating > 5) {
        return res.status(400).send({
          success: false,
          message: "Rating must be a valid number between 0 and 5.",
        });
      }
      parsedRating = numRating;
    }

    // 4. Keep existing imageUrl unless a new image was uploaded
    const uploadedImageUrl =
      req.file?.path || req.file?.secure_url || req.file?.url || "";
    const imageUrl = uploadedImageUrl || existingDoctor.imageUrl || "";

    // 5. Build update payload matching POST /doctors + ManageDoctor fields
    const updatedFields = {
      name: name.trim(),
      speciality: speciality.trim(),
      qualifications: qualifications.trim(),
      services: cleanedServices,
      rating: parsedRating,
      experience: typeof experience === "string" ? experience.trim() : "",
      patients: typeof patients === "string" ? patients.trim() : "",
      imageUrl,
      createdAt: existingDoctor.createdAt || new Date(),
      updatedAt: new Date(),
    };

    const result = await doctorsCollection.updateOne(filter, {
      $set: updatedFields,
    });

    const updatedDoctor = {
      _id: existingDoctor._id,
      ...updatedFields,
    };

    return res.status(200).send({
      success: true,
      message: "Doctor updated successfully!",
      acknowledged: result.acknowledged,
      matchedCount: result.matchedCount,
      modifiedCount: result.modifiedCount,
      doctor: updatedDoctor,
    });
  } catch (error) {
    console.error("Doctor Update Error:", error);
    return res.status(500).send({
      success: false,
      message: error.message || "Failed to update doctor.",
    });
  }
});

app.delete("/doctor/:id", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const result = await dbClient.db("trishal_medical_center").collection("doctors").deleteOne({ _id: new ObjectId(req.params.id) });
    res.send(result);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.get("/all-health-package", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const packages = await dbClient.db("trishal_medical_center").collection("healthpackagecollection").find({}).toArray();
    res.send(packages);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.post("/healthpackage", HealthPackageUpload.single("file"), async (req, res) => {
  try {
    const dbClient = await connectDB();
    const { package_name, package_rate } = req.body;
    const imageUrl = req.file ? req.file.path : "";
    const result = await dbClient.db("trishal_medical_center").collection("healthpackagecollection").insertOne({ package_name, package_rate, imageUrl });
    res.send(result);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.delete("/package/:id", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const result = await dbClient.db("trishal_medical_center").collection("healthpackagecollection").deleteOne({ _id: new ObjectId(req.params.id) });
    res.send(result);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.get("/all-department", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const departments = await dbClient.db("trishal_medical_center").collection("department").find({}).toArray();
    res.send(departments);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});


app.post("/department", upload.single("file"), async (req, res) => {
  try {
    const dbClient = await connectDB();
    const { dept_name, description } = req.body;
    const imageUrl = req.file ? req.file.path : "";
    const result = await dbClient.db("trishal_medical_center").collection("department").insertOne({ dept_name, description, imageUrl });
    res.send(result);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});


const uploadDepartmentImage = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      console.error("Department Image Upload Error:", err);
      return res.status(400).send({
        success: false,
        message: err.message || "Failed to upload department image.",
      });
    }
    next();
  });
};

app.put("/update-department/:deptId", uploadDepartmentImage, async (req, res) => {
  try {
    const { deptId } = req.params;

    if (!ObjectId.isValid(deptId)) {
      return res.status(400).send({
        success: false,
        message: "Invalid department ID.",
      });
    }

    const dbClient = await connectDB();
    const deptCollection = dbClient
      .db("trishal_medical_center")
      .collection("department");

    const filter = { _id: new ObjectId(deptId) };
    const existingDept = await deptCollection.findOne(filter);

    if (!existingDept) {
      return res.status(404).send({
        success: false,
        message: "Department not found.",
      });
    }

    const deptName = req.body.dept_name?.trim() || existingDept.dept_name || "";
    const description =
      req.body.description?.trim() || existingDept.description || "";

    if (!deptName || !description) {
      return res.status(400).send({
        success: false,
        message: "Department name and description are required.",
      });
    }

    const uploadedImageUrl =
      req.file?.path || req.file?.secure_url || req.file?.url || "";
    const imageUrl = uploadedImageUrl || existingDept.imageUrl || "";

    const updatedFields = {
      dept_name: deptName,
      description,
      imageUrl,
      updatedAt: new Date(),
    };

    const result = await deptCollection.updateOne(filter, {
      $set: updatedFields,
    });

    return res.status(200).send({
      success: true,
      message: "Department updated successfully!",
      acknowledged: result.acknowledged,
      matchedCount: result.matchedCount,
      modifiedCount: result.modifiedCount,
      department: {
        _id: existingDept._id,
        ...updatedFields,
      },
    });
  } catch (error) {
    console.error("Department Update Error:", error);
    return res.status(500).send({
      success: false,
      message: error.message || "Failed to update department.",
    });
  }
});



app.delete("/department/:id", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const result = await dbClient.db("trishal_medical_center").collection("department").deleteOne({ _id: new ObjectId(req.params.id) });
    res.send(result);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});














app.put("/users/:email", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const result = await dbClient.db("trishal_medical_center").collection("users").updateOne(
      { email: req.params.email },
      { $set: req.body },
      { upsert: true }
    );
    res.send(result);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.get("/service", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const services = await dbClient.db("trishal_medical_center").collection("services").find({}).toArray();
    res.send(services);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.post("/appoinment", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const appoinment = req.body;
    const appoinmentCollection = dbClient.db("trishal_medical_center").collection("appoinment");
    
    const checkAppionment = {
      treatmentId: appoinment.treatmentId,
      department: appoinment.department,
      name: appoinment.name,
      date: appoinment.date,
      patients_email: appoinment.patients_email,
      patients_name: appoinment.patients_name,
    };

    const existAppoinment = await appoinmentCollection.findOne(checkAppionment);
    if (existAppoinment) {
      return res.send({ success: false, appoinment: existAppoinment });
    }

    const appoinmentResult = await appoinmentCollection.insertOne(appoinment);
    return res.send({ success: true, appoinmentResult });
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.get("/availableservices", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const db = dbClient.db("trishal_medical_center");
    const date = req.query.date || "Dec 8, 2023";
    const availAbleServices = await db.collection("services").find().toArray();
    const bookingAppoinments = await db.collection("appoinment").find({ date }).toArray();

    availAbleServices.forEach((availAbleService) => {
      const BookedAppoinments = bookingAppoinments.filter(
        (bk) => bk.department === availAbleService.dept_name
      );
      const booked = BookedAppoinments.map((b) => b.slot);
      const available = availAbleService.slots.filter((as) => !booked.includes(as));
      availAbleService.slots = available;
    });

    res.send(availAbleServices);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.get("/booking-appoinment", async (req, res) => {
  try {
    const dbClient = `of` + await connectDB(); // keeps connection pattern consistent
    // simplified lookup
    const dbClientRef = await connectDB();
    const appointments = await dbClientRef.db("trishal_medical_center").collection("appoinment")
      .find({ patients_email: req.query.patients_email }).toArray();
    res.send(appointments);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.get("/all-review", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const reviews = await dbClient
      .db("trishal_medical_center")
      .collection("reviewcollection")
      .find({})
      .toArray();

    return res.status(200).send(reviews);
  } catch (error) {
    console.error("Get Reviews Error:", error);
    return res.status(500).send({ error: error.message });
  }
});

app.post("/review", ReviewUpload.single("file"), async (req, res) => {
  try {
    const dbClient = await connectDB();
    const { reviewer_name, review_details } = req.body;
    const imageUrl = req.file ? req.file.path : "";
    const result = await dbClient.db("trishal_medical_center").collection("reviewcollection").insertOne({ reviewer_name, review_details, imageUrl });
    res.send(result);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.delete("/delete-review/:id", async (req, res) => {
  try {
    const dbClient = await connectDB();
    const result = await dbClient.db("trishal_medical_center").collection("reviewcollection").deleteOne({ _id: new ObjectId(req.params.id) });
    res.send(result);
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});

app.get("/", (req, res) => {
  res.send("Hello FROM TRISHAL MEDICAL CENTER World!");
});

// Local development server listener
if (!process.env.VERCEL) {
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log(`Server running locally on port ${PORT}`);
  });
}

// Correct Vercel-native Express app export
module.exports = app;